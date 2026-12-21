async function showScorecard() {
  const message = document.getElementById("updated");
  const scorecard = document.getElementById("scorecard");
  try {
    const match = /^\/matches\/([\w-]+)\/?$/.exec(window.location.pathname)?.[1];
    if (!match) throw new Error("Missing match");
    const cache = await caches.open("krikbuzz-scorecards-v1");
    const response = await cache.match(`/api/matches/${match}/scorecard`);
    if (!response) throw new Error("Missing saved scorecard");
    const card = await response.json();
    message.textContent = `Saved ${new Date(card.cachedAt).toLocaleString()}. Reconnect to see the current score.`;
    for (const innings of card.innings) {
      const section = document.createElement("section");
      const heading = document.createElement("h2");
      heading.textContent = `${innings.score.battingTeam} ${innings.score.runs}/${innings.score.wickets} (${innings.score.overs} overs)`;
      section.append(heading);
      const lineup = document.createElement("ul");
      for (const player of innings.batting) {
        const row = document.createElement("li");
        row.textContent = `${player.name} · ${player.runs} runs from ${player.balls} balls`;
        lineup.append(row);
      }
      section.append(lineup);
      scorecard.append(section);
    }
  } catch {
    message.textContent = "There isn’t a saved scorecard for this match. Open the scorecard once while online to save it.";
  }
}

void showScorecard();
