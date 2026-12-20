const { SlashCommandBuilder } = require('discord.js');
const { getLatestLeagueData, getCurrentSeason } = require('../utils/data');
const { findUniqueTeam } = require('../utils/sheets');
const { getUserTeam } = require('../utils/userMap');
const { getSeasonResults, commonOpponents, recordFor, scoreLine, weekLabel } = require('../utils/seasonResults');
const { card, listFields } = require('../utils/cards');

function summary(team, games) {
  const margin = games.reduce((total, game) => total + game.scored - game.allowed, 0) / games.length;
  const signed = `${margin > 0 ? '+' : ''}${margin.toFixed(1)}`;
  return {
    name: team.region || team.abbrev,
    value: `**${recordFor(games).text}**  ·  **${signed}** pts/game`,
    inline: true,
  };
}

function scores(team, games) {
  const results = games.map(game => `**${scoreLine(game)}** (${weekLabel(game)})`);
  return `${team.abbrev}  ${results.join(', ')}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('commonopponents')
    .setDescription('Compare scores, records and average margins against shared opponents this season')
    .addStringOption(opt => opt.setName('team1').setRequired(true)
      .setDescription('School or abbreviation. Enter only this team to compare against your linked team.'))
    .addStringOption(opt => opt.setName('team2')
      .setDescription('Second school or abbreviation. Defaults to your linked team.')),

  async execute(interaction) {
    await interaction.deferReply();
    const league = await getLatestLeagueData();
    if (!league?.teams) return interaction.editReply('No league data loaded. Ask a mod to run `/loadweek`.');

    const first = findUniqueTeam(league, interaction.options.getString('team1'));
    if (!first) return interaction.editReply('Couldn’t identify one active school for `team1`. Try a team abbreviation.');
    const query = interaction.options.getString('team2');
    const second = query ? findUniqueTeam(league, query) : await getUserTeam(league, interaction.user.id);
    if (!second) return interaction.editReply(query
      ? 'Couldn’t identify one active school for `team2`. Try a team abbreviation.'
      : 'Pass both teams or link your school with `/iam coach:<your name>`.');
    if (first.tid === second.tid) return interaction.editReply('Pick two different teams.');

    const results = getSeasonResults(league);
    const shared = commonOpponents(results.get(Number(first.tid)), results.get(Number(second.tid)));
    const season = getCurrentSeason(league);
    if (!shared.length) {
      return interaction.editReply(`**${first.abbrev}** and **${second.abbrev}** have no completed games against common opponents in ${season} yet.`);
    }

    const lines = shared.map(group => {
      const { opponent } = group;
      const record = results.get(Number(opponent.tid)).record;
      return `**${opponent.region || opponent.abbrev}** (${record.text})\n`
        + `${scores(first, group.first)}  ·  ${scores(second, group.second)}`;
    });
    const embed = card('Common opponents', { season, team: first })
      .setTitle(`${first.abbrev}  vs  ${second.abbrev}`)
      .setDescription(`**${shared.length}** shared opponent${shared.length === 1 ? '' : 's'}  ·  Record and average scoring margin`)
      .addFields(
        summary(first, shared.flatMap(group => group.first)),
        summary(second, shared.flatMap(group => group.second)),
        ...listFields('Results by opponent', lines),
      )
      .setFooter({ text: 'Each team’s score comes first. All completed meetings count.' });
    return interaction.editReply({ embeds: [embed] });
  },
};
