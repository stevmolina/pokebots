### Fixed

- The Run on menu under the message box now shows for a bot on a joined server. Before, opening a thread sent thousands of requests for the list of machines at once; they timed out, the menu stayed hidden, and the app could crash. The app now asks once per bot, asks again after a failure with a longer wait each time, and asks again after a reconnect.
