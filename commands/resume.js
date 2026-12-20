const { SlashCommandBuilder } = require('discord.js');
const { getLatestLeagueData, getCurrentSeason, getTeamName } = require('../utils/data');
const { findUniqueTeam } = require('../utils/sheets');
const { getUserTeam } = require('../utils/userMap');
const { fetchCurrentRankings, findRankForTeam } = require('../utils/currentRankings');
const { optionalSheet } = require('../utils/sheetCache');
const { getSeasonResults, recordFor, scoreLine, weekLabel } = require('../utils/seasonResults');
const { card, listFields } = require('../utils/cards');
const { beginView, buttons } = require('../utils/navigation');

function formatStrength(sos) {
  if (!sos) return 'Pending until opponents have played other teams.';
  const overall = `**#${sos.rank}** nationally  ·  **${sos.pct.toFixed(3)}**`;
  const direct = `**${sos.owp.toFixed(3)}** (${sos.record.text})`;
  if (sos.oowp == null) {
    return `${overall}\nOpponents only  ·  ${direct}\nOpponents’ opponents  ·  Pending`;
  }
  return [
    overall,
    `⅔  Opponents  ·  ${direct}`,
    `⅓  Opponents’ opponents  ·  **${sos.oowp.toFixed(3)}**`,
  ].join('\n');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('resume')
    .setDescription('See a team’s playoff résumé, schedule strength, ranked wins and losses below .500')
    .addStringOption(opt => opt.setName('team')
      .setDescription('School or abbreviation. Defaults to your linked team.')),

  async execute(interaction, navigation) {
    const respond = await beginView(interaction, navigation);
    const league = await getLatestLeagueData();
    if (!league?.teams) return respond('No league data loaded. Ask a mod to run `/loadweek`.');

    const query = navigation?.key ?? interaction.options.getString('team');
    const team = query ? findUniqueTeam(league, query) : await getUserTeam(league, interaction.user.id);
    if (!team) return respond(query
      ? 'Couldn’t identify one active team. Try a school abbreviation like `WVU`.'
      : 'Pass a team or link your school with `/iam coach:<your name>`.');

    const results = getSeasonResults(league);
    const { games, record, sos } = results.get(Number(team.tid));
    const season = getCurrentSeason(league);
    if (!games.length) return respond(`**${team.abbrev}** has no completed games in ${season} yet.`);

    const poll = await optionalSheet(fetchCurrentRankings());
    const hasPoll = !!poll?.entries?.length;
    const rank = findRankForTeam(poll?.entries, team);
    const finals = games.map(game => ({
      ...game,
      record: results.get(Number(game.opponent.tid)).record,
      rank: findRankForTeam(poll?.entries, game.opponent),
    }));
    const winning = finals.filter(g => g.record.wins > g.record.losses);
    const ranked = finals.filter(g => g.rank);
    const rankedWins = ranked.filter(g => g.result === 'W').sort((a, b) => a.rank - b.rank);
    const badLosses = finals.filter(g => g.result === 'L' && g.record.losses > g.record.wins);
    const opponent = g => `${g.rank ? `#${g.rank} ` : ''}${g.opponent.abbrev}`;
    const summary = [
      `**${record.text}** overall`,
      `**${recordFor(winning).text}** vs winning teams`,
      hasPoll ? `**${recordFor(ranked).text}** vs Top 25` : 'Top 25 unavailable',
    ];
    const lines = finals.map(g =>
      `\`${weekLabel(g)}\`  **${scoreLine(g)}**  ·  ${opponent(g)} (${g.record.text})`
    );
    const embed = card('Playoff résumé', { team, season })
      .setTitle(`${rank ? `#${rank}  ` : ''}${getTeamName(team)} (${team.abbrev})`)
      .setDescription(summary.join('  ·  '))
      .addFields(
        { name: 'Strength of schedule', value: formatStrength(sos) },
        { name: 'Ranked wins', value: hasPoll ? rankedWins.map(opponent).join(', ') || 'None' : 'Poll unavailable', inline: true },
        { name: 'Losses to teams below .500', value: badLosses.map(opponent).join(', ') || 'None', inline: true },
        ...listFields('Results  ·  Current opponent records', lines),
      )
      .setFooter({ text: hasPoll
        ? `Rankings use the current Top 25 (${poll.label}). SOS excludes games against ${team.abbrev}.`
        : `Rankings unavailable. SOS excludes games against ${team.abbrev}.` });
    return respond({ embeds: [embed], components: buttons('team', 'resume', team.abbrev, interaction.user.id) });
  },
};
