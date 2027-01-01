// The Python bridge between Pokebots and Keeper Commander. The installer writes it next to Commander,
// and the Keeper driver runs it with the Python of that install. It is kept here as text, so the app
// bundle needs no extra file. A raw template keeps the backslashes of the Python code.

export const KEEPER_HELPER_FILE_NAME = "openbot_keeper.py";

export const KEEPER_HELPER_SCRIPT = String.raw`# OpenBot's bridge to Keeper Commander. OpenBot runs this file with the Python of its own Commander
# install ('python -I'). It does not change Commander; it calls Commander's login flow and vault.
#
# Protocol: one JSON object per line. The first stdin line is the request:
#   {"op": "login" | "list" | "secret" | "logout" | "ksm-setup" | "ksm-client-add" | "ksm-client-remove",
#    "config": {...} | null, ...}
# 'login' also has "email" and "password"; 'secret' has "uid" and "kind" ("password" | "totp");
# 'ksm-client-add' and 'ksm-client-remove' have "name", the name of one machine in the application.
# During 'login', stdout can send {"event": "step", "step": "two-factor" | "device-approval",
# "error": null | "code" | "pending"}; the next stdin line answers it: {"code": "..."}.
# The last stdout line is {"event": "done", "config": {...}, ...} or {"event": "error", "code": "...",
# "config": {...} | null}. Secrets come only on stdin, never in an argument. Commander's own output
# goes to stderr, which OpenBot does not log. The one-time access token of 'ksm-client-add' comes back
# only in its "done" line.

import json
import os
import sys
import tempfile

PROTOCOL = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)
os.environ["KEEPER_CONFIG_STORAGE"] = "file"

import logging  # noqa: E402

logging.basicConfig(level=logging.ERROR, stream=sys.stderr)

from keepercommander import api, cli, utils  # noqa: E402
from keepercommander.auth import login_steps  # noqa: E402
from keepercommander.config_storage import loader  # noqa: E402
from keepercommander.error import KeeperApiError  # noqa: E402
from keepercommander.params import KeeperParams  # noqa: E402
from keepercommander import rest_api, vault  # noqa: E402
from keepercommander.record import get_totp_code  # noqa: E402
from keepercommander.commands.utils import ThisDeviceCommand  # noqa: E402
from keepercommander.loginv3 import LoginV3API  # noqa: E402

SHARED_FOLDER = "Pokebots"
# The Keeper Secrets Manager application that reads the shared folder for every machine.
KSM_APP = "Pokebots"
# A one-time access token works for this many minutes, then Keeper refuses it.
KSM_TOKEN_MINUTES = 60
# Older folder names, newest first. A vault that has only one of these folders keeps using it.
LEGACY_OPENBOT_SHARED_FOLDER = "Shared with OpenBot"
LEGACY_SHARED_FOLDERS = ("Shared with Pokebots", LEGACY_OPENBOT_SHARED_FOLDER)
CODE_CHANNELS = (
    login_steps.TwoFactorChannel.Authenticator,
    login_steps.TwoFactorChannel.TextMessage,
    login_steps.TwoFactorChannel.DuoSecurity,
    login_steps.TwoFactorChannel.RSASecurID,
    login_steps.TwoFactorChannel.KeeperDNA,
    login_steps.TwoFactorChannel.Backup,
)


class Failure(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def send(message):
    PROTOCOL.write(json.dumps(message) + "\n")
    PROTOCOL.flush()


def raise_if_throttled(error):
    if getattr(error, "result_code", "") == "throttled":
        raise Failure("throttled")


def answer():
    line = sys.stdin.readline()
    if not line:
        raise Failure("cancelled")
    value = json.loads(line)
    code = value.get("code") if isinstance(value, dict) else None
    if not isinstance(code, str):
        raise Failure("cancelled")
    return code.strip()


class AccountUi(login_steps.LoginUi):
    """Answers Commander's login steps with the request's password and the user's codes."""

    def __init__(self, password):
        self.password = password
        self.password_tries = 0
        self.approval_asked = False
        self.failure = None

    def on_password(self, step):
        self.password_tries += 1
        if self.password_tries > 1 or not self.password:
            self.failure = "password"
            step.cancel()
            return
        try:
            step.verify_password(self.password)
        except KeeperApiError as error:
            raise_if_throttled(error)

    def on_two_factor(self, step):
        channels = [c for c in step.get_channels() if c.channel_type in CODE_CHANNELS]
        if not channels:
            self.failure = "two-factor-unsupported"
            step.cancel()
            return
        channel = channels[0]
        if channel.channel_type == login_steps.TwoFactorChannel.TextMessage:
            try:
                step.send_push(channel.channel_uid, login_steps.TwoFactorPushAction.TextMessage)
            except KeeperApiError:
                pass
        duration = min(step.get_max_duration(), channel.max_expiration, login_steps.TwoFactorDuration.Forever)
        step.duration = duration
        error = None
        while True:
            send({"event": "step", "step": "two-factor", "error": error})
            code = answer()
            if not code:
                error = "code"
                continue
            try:
                step.send_code(channel.channel_uid, code)
                return
            except KeeperApiError as failure:
                raise_if_throttled(failure)
                error = "code"

    def on_device_approval(self, step):
        error = None
        if self.approval_asked:
            error = "pending"
        else:
            self.approval_asked = True
            for channel in (login_steps.DeviceApprovalChannel.Email, login_steps.DeviceApprovalChannel.KeeperPush):
                try:
                    step.send_push(channel)
                except KeeperApiError:
                    pass
        while True:
            send({"event": "step", "step": "device-approval", "error": error})
            code = answer()
            if not code:
                step.resume()
                return
            for channel in (login_steps.DeviceApprovalChannel.Email, login_steps.DeviceApprovalChannel.TwoFactor):
                try:
                    step.send_code(channel, code)
                    return
                except KeeperApiError as failure:
                    raise_if_throttled(failure)
            error = "code"

    def on_sso_redirect(self, step):
        # An SSO user can also have a master password. A cancel here stops the login with an interrupt.
        step.login_with_password()

    def on_sso_data_key(self, step):
        self.failure = "sso"
        step.cancel()


class StoredSessionUi(login_steps.LoginUi):
    """A stored session needs no answer. Any step means that the session ended."""

    def _ended(self, step):
        step.cancel()

    on_device_approval = _ended
    on_two_factor = _ended
    on_password = _ended
    on_sso_redirect = _ended
    on_sso_data_key = _ended


class Session:
    """Commander's config in a private file only while this process runs."""

    def __init__(self, config):
        self.directory = tempfile.mkdtemp(prefix="keeper-")
        self.path = os.path.join(self.directory, "config.json")
        self.params = KeeperParams(config_filename=self.path)
        self.params.config = dict(config or {})
        self.params.config["config_storage"] = "file"
        with open(self.path, "w", encoding="utf-8") as handle:
            json.dump(self.params.config, handle)
        os.chmod(self.path, 0o600)
        loader.load_config_properties(self.params)
        rest_api.load_server_keys(self.params.config)
        if not self.params.server:
            self.params.server = "keepersecurity.com"
        # Commander waits up to minutes when Keeper throttles; the user gets the reason at once instead.
        self.params.rest_context.fail_on_throttle = True

    def config(self):
        try:
            with open(self.path, encoding="utf-8") as handle:
                return json.load(handle)
        except (OSError, ValueError):
            return self.params.config or None

    def close(self):
        for name in os.listdir(self.directory):
            os.remove(os.path.join(self.directory, name))
        os.rmdir(self.directory)


def login_failure(error):
    text = str(error).lower()
    if "throttl" in text or getattr(error, "result_code", "") == "throttled":
        return "throttled"
    if "commander" in text and ("restrict" in text or "permission" in text or "platform" in text):
        return "plan"
    if "locked" in text:
        return "locked"
    if "auth_failed" in text or "user does not exist" in text or "invalid email" in text:
        return "password"
    return "failed"


def find_shared_folder(params):
    root = params.root_folder
    folders = [params.folder_cache.get(uid) for uid in (root.subfolders if root else [])]
    for name in (SHARED_FOLDER,) + LEGACY_SHARED_FOLDERS:
        for folder in folders:
            if folder and folder.name == name:
                return folder
    return None


def shared_record_uids(params):
    folder = find_shared_folder(params)
    if not folder:
        return set()
    uids = set()
    pending = [folder.uid]
    while pending:
        uid = pending.pop()
        uids.update(params.subfolder_record_cache.get(uid, set()))
        node = params.folder_cache.get(uid)
        pending.extend(node.subfolders if node else [])
    return uids


def field_values(record, field_type):
    if isinstance(record, vault.TypedRecord):
        values = []
        for field in list(record.fields) + list(record.custom):
            if field.type == field_type:
                values.extend(v for v in field.value if isinstance(v, str) and v)
        return values
    if isinstance(record, vault.PasswordRecord):
        value = {"login": record.login, "password": record.password, "url": record.link, "oneTimeCode": record.totp}
        return [value[field_type]] if value.get(field_type) else []
    return []


def login_entry(params, uid):
    record = vault.KeeperRecord.load(params, uid)
    if record is None or not field_values(record, "password"):
        return None
    usernames = field_values(record, "login") or field_values(record, "email")
    revision = params.record_cache.get(uid, {}).get("revision", 0)
    return {
        "uid": uid,
        "title": record.title,
        "username": usernames[0] if usernames else None,
        "urls": field_values(record, "url"),
        "hasTotp": bool(field_values(record, "oneTimeCode")),
        "revision": revision,
    }


def open_stored(request, holder):
    """Signs in with the stored config. The session is in 'holder' before the sign-in, so the clone
    code that Keeper gives at the sign-in goes back to OpenBot also when a later step fails."""
    session = Session(request.get("config"))
    holder.append(session)
    params = session.params
    if not params.user or not params.clone_code:
        raise Failure("expired")
    try:
        api.login(params, login_ui=StoredSessionUi())
    except KeeperApiError as error:
        raise Failure(login_failure(error)) from None
    if not params.session_token:
        raise Failure("expired")
    api.sync_down(params)
    return session


def op_login(request, holder):
    email = request.get("email")
    password = request.get("password")
    if not isinstance(email, str) or not email.strip() or not isinstance(password, str):
        raise Failure("password")
    session = Session(request.get("config"))
    holder.append(session)
    params = session.params
    params.user = email.strip().lower()
    ui = AccountUi(password)
    try:
        api.login(params, new_login=True, login_ui=ui)
    except KeeperApiError as error:
        raise Failure(ui.failure or login_failure(error)) from None
    except Failure:
        raise
    except Exception as error:  # Commander raises plain exceptions for locked and expired accounts.
        raise Failure(ui.failure or login_failure(error)) from None
    if not params.session_token:
        raise Failure(ui.failure or "password")
    send({"event": "step", "step": "setup", "error": None})
    # Persistent login keeps this device signed in, so later calls need no password. Without it the
    # session ends soon after this sign-in, so the connection fails now instead of later.
    if ThisDeviceCommand.is_persistent_login_disabled(params):
        raise Failure("persistent-login")
    LoginV3API.register_encrypted_data_key_for_device(params)
    LoginV3API.set_user_setting(params, "persistent_login", "1")
    try:
        cli.do_command(params, "this-device timeout 30d")
    except Exception:
        logging.error("Keeper Commander could not set the device timeout.")
    api.sync_down(params)
    if not find_shared_folder(params):
        # A shared folder, so the folder can also be shared to the Secrets Manager application later. With
        # no permission flags, the folder gives no one else any right. An older private folder keeps working.
        params.current_folder = ""
        cli.do_command(params, 'mkdir -sf "%s"' % SHARED_FOLDER)
        api.sync_down(params)
    count = sum(1 for uid in shared_record_uids(params) if login_entry(params, uid))
    folder = find_shared_folder(params)
    return {"folder": folder.name if folder else SHARED_FOLDER, "loginCount": count}


def op_list(request, holder):
    session = open_stored(request, holder)
    params = session.params
    logins = [entry for entry in (login_entry(params, uid) for uid in sorted(shared_record_uids(params))) if entry]
    folder = find_shared_folder(params)
    return {"logins": logins, "folder": folder.name if folder else None}


def op_secret(request, holder):
    session = open_stored(request, holder)
    params = session.params
    uid = request.get("uid")
    if not isinstance(uid, str) or uid not in shared_record_uids(params):
        return {"value": None, "urls": []}
    record = vault.KeeperRecord.load(params, uid)
    if record is None:
        return {"value": None, "urls": []}
    # The record's websites now, so OpenBot checks the page again: the list it has can be older.
    websites = field_values(record, "url")
    if request.get("kind") == "totp":
        codes = field_values(record, "oneTimeCode")
        code = get_totp_code(codes[0]) if codes else None
        return {"value": code[0] if code else None, "urls": websites}
    passwords = field_values(record, "password")
    return {"value": passwords[0] if passwords else None, "urls": websites}


def op_logout(request, holder):
    try:
        session = open_stored(request, holder)
    except Failure:
        return {}
    try:
        cli.do_command(session.params, "logout")
    except Exception:
        logging.error("Keeper Commander could not sign out.")
    return {}


def ksm_failure(error):
    """The code of a Keeper error in a Secrets Manager call. Keeper refuses these calls when the account
    has no Secrets Manager add-on, or when the admin does not allow it."""
    text = ("%s %s" % (getattr(error, "result_code", ""), error)).lower()
    if "throttl" in text:
        return "throttled"
    for word in ("forbidden", "not_allowed", "not allowed", "access_denied", "restrict", "secrets manager",
                 "secrets_manager", "ksm", "license", "add-on", "addon", "not enabled", "permission"):
        if word in text:
            return "ksm-off"
    return "failed"


def root_folder(params, name):
    root = params.root_folder
    for uid in (root.subfolders if root else []):
        folder = params.folder_cache.get(uid)
        if folder and folder.name == name:
            return folder
    return None


def ksm_prepare(params):
    """Finds or makes the shared folder, the application and the read-only share of the folder to the
    application. Each part that is there already stays, so a second call changes nothing. As Commander
    commands: 'mkdir -sf "Pokebots"', 'secrets-manager app create Pokebots' and
    'secrets-manager share add --app Pokebots --secret <folder uid>' (read-only without --editable)."""
    from keepercommander.commands.ksm import KSMCommand
    from keepercommander.subfolder import BaseFolderNode

    folder = next(
        (found for found in (root_folder(params, name) for name in (SHARED_FOLDER,) + LEGACY_SHARED_FOLDERS) if found),
        None,
    )
    if folder and folder.type != BaseFolderNode.SharedFolderType:
        raise Failure("folder-private")
    if not folder:
        params.current_folder = ""
        cli.do_command(params, 'mkdir -sf "%s"' % SHARED_FOLDER)
        api.sync_down(params)
        folder = root_folder(params, SHARED_FOLDER)
        if not folder or folder.type != BaseFolderNode.SharedFolderType:
            raise Failure("failed")
    try:
        app = KSMCommand.get_app_record(params, KSM_APP)
        if not app:
            KSMCommand.add_new_v5_app(params, KSM_APP, False, "json")
            api.sync_down(params)
            app = KSMCommand.get_app_record(params, KSM_APP)
            if not app:
                raise Failure("failed")
        app_uid = app.get("record_uid")
        shares = {}
        for info in KSMCommand.get_app_info(params, app_uid):
            for share in info.shares or []:
                shares[utils.base64_url_encode(share.secretUid)] = share
        share = shares.get(folder.uid)
        if share is None:
            KSMCommand.add_app_share(params, [folder.uid], app_uid, False)
        elif share.editable:
            KSMCommand.update_app_share(params, [folder.uid], app_uid, False)
    except KeeperApiError as error:
        raise Failure(ksm_failure(error)) from None
    return folder, app_uid


def ksm_clients(params, app_uid, name):
    from keepercommander.commands.ksm import KSMCommand

    return [client for info in KSMCommand.get_app_info(params, app_uid) for client in info.clients if client.id == name]


def ksm_client_name(request):
    name = request.get("name")
    if not isinstance(name, str) or not name.strip() or len(name) > 128:
        raise Failure("failed")
    return name


def op_ksm_setup(request, holder):
    session = open_stored(request, holder)
    folder, _ = ksm_prepare(session.params)
    return {"folder": folder.name}


def op_ksm_client_add(request, holder):
    """A new one-time access token for one machine, after 'ksm-setup'. A machine of the same name loses
    its device first, so a new token replaces the old access. As a Commander command:
    'secrets-manager client add --app Pokebots --name <name> --first-access-expires-in-min 60
    --unlock-ip --return-tokens'."""
    from keepercommander.commands.ksm import KSMCommand

    name = ksm_client_name(request)
    session = open_stored(request, holder)
    params = session.params
    folder, app_uid = ksm_prepare(params)
    try:
        if ksm_clients(params, app_uid, name):
            KSMCommand.remove_client(params, app_uid, [name], force=True)
        tokens = KSMCommand.add_client(
            params, app_uid, 1, True, KSM_TOKEN_MINUTES, None, client_name=name, silent=True
        )
    except KeeperApiError as error:
        raise Failure(ksm_failure(error)) from None
    token = tokens[0].get("oneTimeToken") if tokens else None
    if not isinstance(token, str) or not token:
        raise Failure("failed")
    return {"token": token, "folder": folder.name}


def op_ksm_client_remove(request, holder):
    """Removes one machine's device from the application: that machine stops reading at once. As a
    Commander command: 'secrets-manager client remove --app Pokebots --client <name> --force'."""
    from keepercommander.commands.ksm import KSMCommand

    name = ksm_client_name(request)
    session = open_stored(request, holder)
    params = session.params
    try:
        app = KSMCommand.get_app_record(params, KSM_APP)
        if not app:
            return {"removed": False}
        app_uid = app.get("record_uid")
        if not ksm_clients(params, app_uid, name):
            return {"removed": False}
        KSMCommand.remove_client(params, app_uid, [name], force=True)
    except KeeperApiError as error:
        raise Failure(ksm_failure(error)) from None
    return {"removed": True}


OPERATIONS = {
    "login": op_login,
    "list": op_list,
    "secret": op_secret,
    "logout": op_logout,
    "ksm-setup": op_ksm_setup,
    "ksm-client-add": op_ksm_client_add,
    "ksm-client-remove": op_ksm_client_remove,
}


def main():
    holder = []
    try:
        request = json.loads(sys.stdin.readline() or "null")
        operation = OPERATIONS.get(request.get("op")) if isinstance(request, dict) else None
        if operation is None:
            raise Failure("failed")
        result = operation(request, holder)
        config = holder[0].config() if holder else None
        if request.get("op") == "logout":
            config = None
        send(dict(result, event="done", config=config))
        return 0
    except Failure as failure:
        config = holder[0].config() if holder else None
        send({"event": "error", "code": failure.code, "config": config})
        return 1
    except Exception:
        logging.error("Keeper Commander failed.", exc_info=False)
        config = holder[0].config() if holder else None
        send({"event": "error", "code": "failed", "config": config})
        return 1
    finally:
        for session in holder:
            try:
                session.close()
            except OSError:
                pass


if __name__ == "__main__":
    sys.exit(main())
`;
