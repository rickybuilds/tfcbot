# Discord point games

Use `!casino` in the configured casino channel and select **Open Casino**. Place wagers and play turns in the Activity. The account balance is shared with match predictions. Casino play does not affect Elo or prediction stake progression.

- **Roulette** uses a single-zero wheel. Place multiple chips, including splits and outside bets, before spinning.
- **Coin Flip** returns twice the stake for a correct choice.
- **Baccarat** uses automatic punto banco third-card rules. A Player win returns twice the stake, a Banker win returns the stake plus 95% profit rounded down, and a correct Tie bet returns nine times the stake. A tie returns Player and Banker stakes.
- **Blackjack** seats five players. The table deals when full or when the join timer ends. Use Hit, Stand, Double, or Split on your turn.
- **Keno** draws 20 distinct numbers from 1 to 80. Choose two through six numbers and check the displayed paytable before drawing.
- **Duels** challenge another player in the Casino. Only the named player can accept or decline. Pending challenges expire after two minutes and reserve no points. Both players must still cover the stake at acceptance. The randomly selected winner gets the opponent's stake.
- **Craps** has shared tables. An active round from the former chat panel appears as **Carryover table** on the first Activity visit.

`!bank` shows available and held points. `!give @player <points>` transfers available points. Owner refunds and admin recovery commands remain in chat. The prediction owner can use `!pred house` for casino ledger totals.

Set `CASINO_CHANNEL_ID` to the Discord casino channel and `POINT_GAMES_ENABLED=1` to enable games independently. If the latter is unset, it follows `PREDICTIONS_ENABLED`. See [Activity setup](../activity/README.md) for the bundle and mobile support. `!pred pause` pauses new bets and duel acceptance.

## Craps wagers

Stakes and odds have no table cap. Each wager must fit your available balance. The last ten rolls show your net points per wager. Use **Rebet** to repeat a settled wager at its original stake when eligible. Winning Place and Hardway bets stay up automatically.

- **Buy** 4 or 10 pays 2:1 and Buy 5 or 9 pays 3:2. Profit rounds down, then a winning bet pays a 5% commission on the stake rounded up. Buy bets default to off on come-out rolls and settle on the number or a working seven.

Select a chip or enter a whole number from 1 to 1,000. A Pass Line bet wins on a come-out 7 or 11 and loses on 2, 3, or 12. Don't Pass wins on 2 or 3, pushes on 12, and loses on 7 or 11. Otherwise the roll sets the point. Pass wins if the point repeats before a 7. Don't Pass wins if 7 rolls first.

**Your wagers** lists held bets, with **Take down** and working-state controls where applicable. A table closes after ten minutes without play and refunds unresolved stakes.

- **Place** bets pay 9:5 on 4 or 10, 7:5 on 5 or 9, and 7:6 on 6 or 8. They carry over on a point win and are off on the next come-out roll by default.
- **Come** and **Don't Come** become available after the table point is set. The next roll either settles the bet or gives it its own point. Come wins on its number before 7. Don't Come wins if 7 comes first.
- **Odds** can sit behind an established line, Come, or Don't Come bet. Pass and Come odds pay 2:1 on 4 or 10, 3:2 on 5 or 9, and 6:5 on 6 or 8. Don't odds pay the inverse. Fractional returns are rounded down.
- **Hardways** win on doubles before an easy version of the number or 7. A hard 4 or 10 pays 7:1 and a hard 6 or 8 pays 9:1. **Lay** bets win when 7 comes before the selected number, paying true odds less a 5% commission rounded up on the profit.
- **Field**, **Any craps**, and individual propositions settle on the next roll. Field pays 3:1 on 2 and 12 and 1:1 on 3, 4, 9, 10 and 11. Any craps pays 7:1 on 2, 3 or 12. Individual propositions pay 30:1 for 2 or 12 and 15:1 for 3 or 11.
- **Horn** splits the stake equally across 2, 3, 11 and 12. The stake must be a multiple of four. A 2 or 12 returns 31 times its quarter of the stake. A 3 or 11 returns 16 times its quarter.
- **Fire** tracks the shooter's distinct points made. Place it before the first point. Four or five distinct points pay 24:1 or 249:1 at seven-out. Making all six pays 999:1 immediately.
