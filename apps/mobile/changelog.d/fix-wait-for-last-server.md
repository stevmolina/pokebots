### Fixed

- The app now opens on the server you opened last when that server is far away. Before, it opened
  another server if the last one needed more than 4 seconds to connect. Now it waits up to 15 seconds,
  and it still opens another server early when the last one is offline or refuses the connection.
