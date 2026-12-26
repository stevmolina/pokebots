import { basename, dirname } from "node:path";
import { Context, Effect, Layer, ManagedRuntime, Result, Schema } from "effect";
import { accessSync, chmodSync, constants, existsSync, statSync } from "node:fs";
import { DatabaseSync, constants as constants$1 } from "node:sqlite";
import { createInterface } from "node:readline";
// src/backend/agent-data/agent-database-host.ts
/** Mirrors `AGENT_DATABASE_METADATA_TABLE`; inlined because the protocol module must stay type-only here. */
var METADATA_TABLE = "openbot_metadata";
/** Mirrors `AGENT_DATABASE_SCHEMA_VERSION`, for the same reason. */
var SCHEMA_VERSION = 1;
var MAX_OPEN_DATABASES = 8;
/** Virtual table modules an agent may build on. Everything else reaches a file or the engine's internals. */
var ALLOWED_VTABLE_MODULES = /* @__PURE__ */ new Set([
	"fts5",
	"fts5vocab",
	"rtree",
	"rtreecheck"
]);
/**
* PRAGMAs those modules run from inside an agent's statement: FTS5 reads `data_version` on each
* access, and R*Tree reads `page_size` when it creates a table. Allowed only as reads, with no
* argument; both report a number and change nothing.
*/
var MODULE_PRAGMAS = /* @__PURE__ */ new Set(["data_version", "page_size"]);
/**
* Result codes `node:sqlite` reports on `error.errcode` but does not export as constants, unlike the
* authorizer action codes.
*/
var SQLITE_BUSY = 5;
var SQLITE_FULL = 13;
/** `SQLITE_READONLY_ROLLBACK`: the file has a hot journal that a read-only connection cannot roll back. */
var SQLITE_READONLY_ROLLBACK = 776;
/**
* `SQLITE_READONLY`, the primary code in the low byte of the extended codes this host meets on a
* write: the file is read-only (8), its folder is read-only so no journal can be made (1544), or the
* file was replaced while a connection held the old one (1032).
*/
var SQLITE_READONLY = 8;
/** Functions SQLite can compile in that read, write, or load code from the filesystem. */
var DENIED_FUNCTIONS = /* @__PURE__ */ new Set([
	"load_extension",
	"readfile",
	"writefile",
	"edit",
	"fts3_tokenizer"
]);
var open = /* @__PURE__ */ new Map();
/** True only while the current statement is one `AgentTables` wrote to set up the file itself. */
var provisioning = false;
/**
* Tables the agent behind the current statement did not create. Set per request rather than per
* connection, because one cached connection serves every agent.
*/
var protectedTables = /* @__PURE__ */ new Set();
/**
* The containment boundary. Read-only handles and the statement scanner both sit in front of this,
* but this is the one that SQLite itself enforces, on the compiled statement rather than on its
* text. Denying `SQLITE_ATTACH` alone closes both `ATTACH DATABASE` and `VACUUM INTO '<path>'` --
* the only two ways statement text can name a file.
*/
function authorize(action, first, second, _database, triggerOrView) {
	switch (action) {
		case constants$1.SQLITE_ATTACH:
		case constants$1.SQLITE_DETACH: return constants$1.SQLITE_DENY;
		case constants$1.SQLITE_PRAGMA: return second === null && first !== null && MODULE_PRAGMAS.has(first.toLowerCase()) ? constants$1.SQLITE_OK : constants$1.SQLITE_DENY;
		case constants$1.SQLITE_CREATE_VTABLE: return second !== null && ALLOWED_VTABLE_MODULES.has(second.toLowerCase()) ? constants$1.SQLITE_OK : constants$1.SQLITE_DENY;
		case constants$1.SQLITE_FUNCTION: return second !== null && DENIED_FUNCTIONS.has(second.toLowerCase()) ? constants$1.SQLITE_DENY : constants$1.SQLITE_OK;
		case constants$1.SQLITE_INSERT:
		case constants$1.SQLITE_UPDATE:
		case constants$1.SQLITE_DELETE: return first === METADATA_TABLE && !(provisioning && triggerOrView === null) ? constants$1.SQLITE_DENY : constants$1.SQLITE_OK;
		case constants$1.SQLITE_DROP_TABLE:
		case constants$1.SQLITE_DROP_VTABLE: return tableOwnedByAnother(first);
		case constants$1.SQLITE_ALTER_TABLE: return tableOwnedByAnother(second);
		case constants$1.SQLITE_CREATE_TRIGGER:
		case constants$1.SQLITE_DROP_TRIGGER:
		case constants$1.SQLITE_DROP_TEMP_TRIGGER: return tableOwnedByAnother(second);
		case constants$1.SQLITE_CREATE_TEMP_TRIGGER: return constants$1.SQLITE_DENY;
		default: return constants$1.SQLITE_OK;
	}
}
function tableOwnedByAnother(table) {
	if (provisioning) return constants$1.SQLITE_OK;
	if (table === null) return constants$1.SQLITE_OK;
	const name = table.toLowerCase();
	return name === METADATA_TABLE || protectedTables.has(name) ? constants$1.SQLITE_DENY : constants$1.SQLITE_OK;
}
function openDatabase(request) {
	const key = `${request.mode}:${request.databasePath}`;
	const cached = open.get(key);
	if (cached) {
		cached.lastUsedAt = Date.now();
		return cached.database;
	}
	if (!request.provision && !existsSync(request.databasePath)) throw new HostFailure("missing", `${basename(request.databasePath)} does not exist yet. Write something to it first.`);
	const database = new DatabaseSync(request.databasePath, {
		readOnly: request.mode === "read",
		allowExtension: false,
		enableForeignKeyConstraints: true,
		enableDoubleQuotedStringLiterals: false,
		timeout: request.limits.busyTimeoutMs
	});
	try {
		checkSchemaVersion(database, request.mode);
		database.exec("PRAGMA trusted_schema = OFF");
		database.exec(`PRAGMA max_page_count = ${request.limits.maxPageCount}`);
		if (typeof database.setAuthorizer !== "function") throw new HostFailure("internal", "Shared data is unavailable in this build.");
		database.setAuthorizer(authorize);
	} catch (error) {
		database.close();
		throw error;
	}
	evictOldest();
	open.set(key, {
		database,
		lastUsedAt: Date.now()
	});
	return database;
}
/**
* Refuses a file that a newer release made, before any statement can change it. A file of an
* earlier release has version 0, which is the schema of version 1; a write connection records 1.
* Agents cannot change the version: the authorizer refuses every PRAGMA that writes.
*/
function checkSchemaVersion(database, mode) {
	const row = database.prepare("PRAGMA user_version").get();
	const version = row === void 0 ? 0 : Number(row.user_version);
	if (version > SCHEMA_VERSION) throw new HostFailure("newer-schema", `A newer version of OpenBot made the shared tables file (schema ${version}; this version reads ${SCHEMA_VERSION}). Nothing was read or changed. Install the newer version of OpenBot to use the shared tables.`);
	if (mode === "write" && version < SCHEMA_VERSION) database.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}
function evictOldest() {
	while (open.size >= MAX_OPEN_DATABASES) {
		let oldestKey = null;
		let oldestAt = Number.POSITIVE_INFINITY;
		for (const [key, entry] of open) if (entry.lastUsedAt < oldestAt) {
			oldestAt = entry.lastUsedAt;
			oldestKey = key;
		}
		if (oldestKey === null) return;
		closeKey(oldestKey);
	}
}
function closeKey(key) {
	const entry = open.get(key);
	if (!entry) return;
	open.delete(key);
	try {
		entry.database.close();
	} catch {}
}
function closePath(databasePath) {
	for (const mode of ["read", "write"]) closeKey(`${mode}:${databasePath}`);
}
/** A failure that already carries the sentence a model should read. */
var HostFailure = class extends Schema.TaggedError()("AgentDatabaseHostFailure", {
	kind: Schema.Literals([
		"sqlite",
		"not-authorized",
		"size-limit",
		"busy",
		"missing",
		"newer-schema",
		"internal"
	]),
	message: Schema.String,
	sqliteCode: Schema.optional(Schema.Number)
}) {
	constructor(kind, message, sqliteCode) {
		super({
			kind,
			message,
			...sqliteCode === void 0 ? {} : { sqliteCode }
		});
	}
	get failure() {
		return {
			kind: this.kind,
			message: this.message,
			...this.sqliteCode === void 0 ? {} : { sqliteCode: this.sqliteCode }
		};
	}
};
function cellValue(value, maxCellChars) {
	if (value === null || value === void 0) return null;
	if (value instanceof Uint8Array) return { blobBytes: value.byteLength };
	if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
	if (typeof value === "number") return value;
	const text = String(value);
	return text.length > maxCellChars ? `${text.slice(0, maxCellChars)}…` : text;
}
function readRows(statement, parameters, limits) {
	const columns = statement.columns().map((column, index) => column.name ?? column.column ?? `column${index + 1}`);
	statement.setReturnArrays(true);
	const rows = [];
	let bytes = 0;
	let truncated = false;
	for (const raw of statement.iterate(...parameters)) {
		if (rows.length >= limits.maxRows || bytes >= limits.maxResultBytes) {
			truncated = true;
			break;
		}
		const row = (Array.isArray(raw) ? raw : Object.values(raw)).map((value) => cellValue(value, limits.maxCellChars));
		bytes += JSON.stringify(row).length;
		rows.push(row);
	}
	return {
		columns,
		rows,
		truncated,
		changes: 0,
		lastInsertRowid: null
	};
}
function runStatement(statement, parameters) {
	const result = statement.run(...parameters);
	const rowid = result.lastInsertRowid;
	return {
		columns: [],
		rows: [],
		truncated: false,
		changes: Number(result.changes),
		lastInsertRowid: typeof rowid === "bigint" ? Number.isSafeInteger(Number(rowid)) ? Number(rowid) : null : rowid
	};
}
/**
* SQLite's own sentence is usually the best one a model can get -- "no such table: users" and
* "UNIQUE constraint failed: users.email" are exactly what it needs to fix its next call. Only the
* four that would mislead are rewritten, and the absolute path is removed from every one of them
* because these sentences are logged and shown.
*/
function toFailure(error, request) {
	const { databasePath } = request;
	if (error instanceof HostFailure) return redactFailure(error.failure, databasePath);
	const code = typeof error === "object" && error !== null && "errcode" in error ? Number(error.errcode) : void 0;
	const message = error instanceof Error ? error.message : String(error);
	if (code === SQLITE_FULL) return {
		kind: "size-limit",
		message: "The shared database reached its 256 MB limit. Delete rows or tables that are no longer needed.",
		sqliteCode: code
	};
	if (request.mode === "write" && code !== void 0 && (code & 255) === SQLITE_READONLY) return {
		kind: "sqlite",
		message: "Nothing was saved, because OpenBot does not have permission to change the shared tables file or its Data folder. The user account that runs OpenBot needs permission to change that folder and the files in it.",
		sqliteCode: code
	};
	if (code === SQLITE_BUSY) return {
		kind: "busy",
		message: "The shared database was busy with another statement. Try the call again.",
		sqliteCode: code
	};
	if (/not authorized/i.test(message)) return {
		kind: "not-authorized",
		message: "SQLite refused part of this statement. ATTACH, DETACH, PRAGMA, VACUUM, extensions, and TEMP triggers are not available, and a table another agent created cannot be dropped, altered, or given a trigger.",
		...code === void 0 ? {} : { sqliteCode: code }
	};
	return redactFailure({
		kind: "sqlite",
		message,
		...code === void 0 ? {} : { sqliteCode: code }
	}, databasePath);
}
function redactFailure(failure, databasePath) {
	return {
		...failure,
		message: failure.message.replaceAll(databasePath, basename(databasePath))
	};
}
/**
* Runs `PRAGMA quick_check(20)` on `openbot.db` and returns one row for each line that it reports.
* The connection is its own and has no authorizer: the statement is fixed and the main process gives
* the path. It is read-only, so its close never checkpoints or removes the write-ahead log.
*/
function checkIntegrity(databasePath) {
	return Effect.try({
		try: () => {
			const database = new DatabaseSync(databasePath, {
				readOnly: true,
				timeout: 5e3
			});
			try {
				return {
					columns: ["quick_check"],
					rows: database.prepare("PRAGMA quick_check(20)").all().map((row) => [String(row.quick_check)]),
					truncated: false,
					changes: 0,
					lastInsertRowid: null
				};
			} finally {
				database.close();
			}
		},
		catch: (error) => {
			const code = typeof error === "object" && error !== null && "errcode" in error ? Number(error.errcode) : void 0;
			const failure = redactFailure({
				kind: "sqlite",
				message: error instanceof Error ? error.message : String(error)
			}, databasePath);
			return new HostFailure(failure.kind, failure.message, code);
		}
	});
}
function databaseCall(request, operation) {
	return Effect.try({
		try: operation,
		catch: (error) => {
			const failure = toFailure(error, request);
			return new HostFailure(failure.kind, failure.message, failure.sqliteCode);
		}
	});
}
/**
* A write that a deadline stopped can leave a hot journal. A read-only connection cannot roll it back,
* so every read fails, and every new table too, because a schema change reads first (#6353). One read
* on the write connection rolls the journal back; the caller then runs its read once more.
*/
function rollBackHotJournal(request) {
	return databaseCall(request, () => {
		openDatabase({
			...request,
			mode: "write"
		}).prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
	});
}
/**
* A write connection that SQLite opened read-only stays read-only, and one that holds a replaced
* file never sees the new one, so every later write fails until the app restarts (#9225). Both
* connections of the file are closed, the owner gets back read and write access to the folder, the
* file, and its journal or WAL files, and the caller runs the write once more on a new connection.
* SQLite refused the write before it changed anything, so the second run cannot save it twice. Bits
* are only added, and `chmod` cannot change a file another account owns; that case keeps failing
* with its sentence.
*/
function reopenWritable(request) {
	return Effect.sync(() => {
		closePath(request.databasePath);
		const folder = dirname(request.databasePath);
		for (const [path, ownerBits] of [
			[folder, 448],
			[request.databasePath, 384],
			[`${request.databasePath}-journal`, 384],
			[`${request.databasePath}-wal`, 384],
			[`${request.databasePath}-shm`, 384]
		]) try {
			accessSync(path, constants.R_OK | constants.W_OK);
		} catch {
			try {
				chmodSync(path, statSync(path).mode | ownerBits);
			} catch {}
		}
	});
}
var AgentDatabaseHost = class AgentDatabaseHost extends Context.Service()("openbot/agent-data/AgentDatabaseHost") {
	static layer = Layer.effect(AgentDatabaseHost, Effect.gen(function* () {
		yield* Effect.addFinalizer(() => Effect.sync(closeEverything));
		const execute = Effect.fn("AgentDatabaseHost.execute")(function* (request) {
			if (request.kind === "close") {
				yield* Effect.sync(() => closePath(request.databasePath));
				return {
					columns: [],
					rows: [],
					truncated: false,
					changes: 0,
					lastInsertRowid: null
				};
			}
			if (request.kind === "integrity-check") return yield* checkIntegrity(request.databasePath);
			return yield* Effect.acquireUseRelease(Effect.sync(() => {
				provisioning = request.provision;
				protectedTables = new Set(request.protectedTables.map((table) => table.toLowerCase()));
			}), () => {
				const run = Effect.gen(function* () {
					const database = yield* databaseCall(request, () => openDatabase(request));
					const statement = yield* databaseCall(request, () => database.prepare(request.sql));
					return yield* databaseCall(request, () => request.mode === "read" ? readRows(statement, request.parameters, request.limits) : runStatement(statement, request.parameters));
				});
				return run.pipe(Effect.catchIf((failure) => request.mode === "read" && failure.sqliteCode === SQLITE_READONLY_ROLLBACK, () => rollBackHotJournal(request).pipe(Effect.andThen(run))), Effect.catchIf((failure) => request.mode === "write" && failure.sqliteCode !== void 0 && (failure.sqliteCode & 255) === SQLITE_READONLY, () => reopenWritable(request).pipe(Effect.andThen(run))));
			}, () => Effect.sync(() => {
				provisioning = false;
				protectedTables = /* @__PURE__ */ new Set();
			}));
		});
		return AgentDatabaseHost.of({ execute });
	}));
};
var runtime = ManagedRuntime.make(AgentDatabaseHost.layer);
function handle(request) {
	const result = runtime.runSync(Effect.result(AgentDatabaseHost.use((host) => host.execute(request))));
	return Result.isFailure(result) ? {
		id: request.id,
		ok: false,
		failure: result.failure.failure
	} : {
		id: request.id,
		ok: true,
		result: result.success
	};
}
/**
* `process.parentPort` exists only when Electron forked this file as a `utilityProcess`. It is read
* through a guard rather than Electron's own type, because this file must not import Electron.
*/
function isParentPort(value) {
	return typeof value === "object" && value !== null && "postMessage" in value && "start" in value;
}
var parentPort = isParentPort(process.parentPort) ? process.parentPort : void 0;
function accept(value, respond) {
	if (!isRequest(value)) return;
	respond(handle(value));
}
function isRequest(value) {
	return typeof value === "object" && value !== null && "kind" in value && "id" in value;
}
function closeEverything() {
	for (const key of [...open.keys()]) closeKey(key);
}
/**
* Sent once, after every import above has loaded and the transport listens. The supervisor arms a
* statement deadline only after this, so a slow start of the process is not reported as a slow
* statement or ended as a runaway one.
*/
var READY = { kind: "ready" };
if (parentPort) {
	parentPort.on("message", (message) => accept(message.data, (response) => parentPort.postMessage(response)));
	parentPort.start();
	parentPort.postMessage(READY);
} else {
	const lines = createInterface({ input: process.stdin });
	lines.on("line", (line) => {
		if (line.trim().length === 0) return;
		let parsed;
		try {
			parsed = JSON.parse(line);
		} catch {
			return;
		}
		accept(parsed, (response) => process.stdout.write(`${JSON.stringify(response)}\n`));
	});
	lines.on("close", () => {
		Effect.runSync(runtime.disposeEffect);
		process.exit(0);
	});
	process.stdout.write(`${JSON.stringify(READY)}\n`);
}
export {};
