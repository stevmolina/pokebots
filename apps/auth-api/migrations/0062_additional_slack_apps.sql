-- Keep the original table writable while the previous account service is still running.
CREATE TABLE slack_additional_app_routes (
  team_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  host_id TEXT NOT NULL REFERENCES remote_hosts(host_id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_user_id TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, app_id)
);

CREATE INDEX slack_additional_app_routes_host ON slack_additional_app_routes(host_id);

CREATE VIEW slack_installation_routes AS
SELECT team_id, app_id, host_id, account_id, bot_user_id, connected_at, 0 AS additional
FROM slack_workspace_routes
UNION ALL
SELECT team_id, app_id, host_id, account_id, bot_user_id, connected_at, 1 AS additional
FROM slack_additional_app_routes;
