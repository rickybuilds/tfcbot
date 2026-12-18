# Discord Casino Activity

Run `!casino` and select **Open Casino** to pick a game.

**Players here** shows Discord display names and the last game or Craps table each person was viewing in the same casino channel. The roster updates every five seconds and drops entries after twenty seconds without an update.

Select **Craps** and join a shared table. Choose a chip or enter a custom stake and tap the felt. Additional wagers are under **Odds & proposition bets**. Use **Your wagers** to take down eligible bets or set them to on, off, or auto. An active round from the old chat panel appears as **Carryover table**.

An Activity table closes after ten minutes without a successful bet, roll, or wager removal. Unresolved stakes are returned, and players at the closed table go back to the room. Joining or viewing a table already in play does not reset the timer.

Select **Blackjack**. Open the shared table, choose a wager of 1–500 points, and take a seat. The table deals when all five seats fill or the 60-second countdown ends. The opener can deal early once someone has a seat. Play proceeds in seat order, with a 60-second turn that stands automatically on timeout.

Select **Roulette**. Set a chip value and tap pockets, outside bets, or the dots between adjacent numbers. The **Bet picker** can place any supported bet without scrolling the felt. Add more chips before spinning, up to the configured total per spin (100 points by default). All chips settle against the same single-zero result. Use **Repeat bet** on an empty felt to restore the last spin’s chips in the current window.

Select **Keno**. Choose to pick two through six of the 80 numbers. Each play draws 20 distinct numbers. The payout line shows the total return for matching numbers at the selected pick count. The same point balance funds every game.

**Coin Flip** and **Baccarat** settle immediately. Under **Duels**, challenge another player in the Casino. Only the recipient can accept or decline. An unanswered challenge expires after two minutes.

## Enable on the bot host

1. In the Discord Developer Portal, enable Activities for the existing bot application. Use that application's OAuth2 client ID and client secret. Add the redirect URI required by the Discord Activity setup guide for the embedded authorization flow.
2. From the repository root, run `npm ci --prefix activity` and `npm run build --prefix activity`. Build again when the client changes.
3. Configure the bot process with `CRAPS_ACTIVITY_PORT` (for example `3190`), `DISCORD_ACTIVITY_CLIENT_ID`, and `DISCORD_ACTIVITY_CLIENT_SECRET`. Keep the secret in the bot environment. Leaving the port unset disables the Activity.
4. Reverse proxy a dedicated HTTPS hostname to the bot's loopback listener on that port. In the Activity's **URL Mappings**, map the root prefix `/` to that hostname. Serve the client and API from the same mapping.
5. Restart the bot with the updated environment, then run `!casino` in the configured casino channel and choose **Open Casino**. Test with a user authorized to launch the Activity in the Developer Portal before making it available to the whole server.
6. For phone support, select the app in Discord’s Developer Portal, open **Activities → Settings**, enable **iOS** and **Android** under supported platforms, and save. Then launch the same `!casino` button inside the Discord mobile app. [Discord mobile Activity guide](https://docs.discord.com/developers/activities/development-guides/mobile)

The launch button gives that Discord user five minutes to sign in. The server exchanges the SDK authorization code and verifies the Discord user before creating a two-hour room session. Refreshing or popping out the Activity signs in again and resumes that session for the same Discord account. You can rejoin your table from the room if it is still open. Reopen from the board when the session expires or the bot restarts. Balances and individual wagers are read from the bot database. The browser sends wager choices and the displayed round revision. The bot checks funds, eligibility and revision and settles rolls.

[Discord Activity setup](https://docs.discord.com/developers/activities/building-an-activity)

## Updating the running casino

On the server, run `npm run deploy` from `/root/tfcbot` on `main`. This pulls the latest main branch, installs Activity dependencies from the lockfile, rebuilds the Activity, and restarts the PM2 process `tfcbot`. If a step fails, the command stops there. Reopen the Activity with `!casino` after the restart.
