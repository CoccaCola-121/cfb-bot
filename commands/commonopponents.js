const { SlashCommandBuilder } = require('discord.js');
const { getLatestLeagueData, getCurrentSeason } = require('../utils/data');
const { findUniqueTeam } = require('../utils/sheets');
const { getUserTeam } = require('../utils/userMap');
const { getSeasonResults, commonOpponents, recordFor, scoreLine, weekLabel } = require('../utils/seasonResults');
const { card, listFields } = require('../utils/cards');

const MAX_TEAMS = 6;
const options = Array.from({ length: MAX_TEAMS }, (_, i) => `team${i + 1}`);
const data = new SlashCommandBuilder()
  .setName('commonopponents')
  .setDescription('Compare scores, records and average margins against opponents every selected school played');
for (const name of options) {
  data.addStringOption(opt => opt.setName(name).setRequired(name === 'team1')
    .setDescription(name === 'team1'
      ? 'School or comma-separated list. Enter one school to compare it with your linked team.'
      : 'Another school or abbreviation to include.'));
}

async function selectTeams(interaction, league) {
  const inputs = options.flatMap(name =>
    (interaction.options.getString(name) || '').split(/[,;\n]+/)
      .map(value => ({ name, query: value.trim() })).filter(input => input.query)
  );
  if (!inputs.length) return { error: 'Enter a school name or abbreviation in `team1`.' };

  const selected = new Map();
  for (const { name, query } of inputs) {
    const team = findUniqueTeam(league, query);
    if (!team) return { error: `Couldn’t identify one active school in \`${name}\`. Try team abbreviations.` };
    selected.set(team.tid, team);
    if (selected.size === MAX_TEAMS) break;
  }
  if (inputs.length === 1) {
    const linked = await getUserTeam(league, interaction.user.id);
    if (!linked) return { error: 'Pass another team or link your school with `/iam coach:<your name>`.' };
    selected.set(linked.tid, linked);
  }
  if (selected.size < 2) return { error: 'Pick at least two different teams.' };
  return { teams: [...selected.values()] };
}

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
  data,

  async execute(interaction) {
    await interaction.deferReply();
    const league = await getLatestLeagueData();
    if (!league?.teams) return interaction.editReply('No league data loaded. Ask a mod to run `/loadweek`.');

    const { teams, error } = await selectTeams(interaction, league);
    if (error) return interaction.editReply(error);

    const results = getSeasonResults(league);
    const shared = commonOpponents(teams.map(team => results.get(Number(team.tid))));
    const season = getCurrentSeason(league);
    const title = teams.map(team => team.abbrev).join('  vs  ');
    if (!shared.length) {
      return interaction.editReply(`**${title}**\nThese teams have no common opponents yet in ${season}. Only completed games count.`);
    }

    const lines = shared.map(({ opponent, meetings }) => {
      const record = results.get(Number(opponent.tid)).record;
      const scoresByTeam = teams.map((team, i) => scores(team, meetings[i]));
      return `**${opponent.region || opponent.abbrev}** (${record.text})\n`
        + scoresByTeam.join(teams.length === 2 ? '  ·  ' : '\n');
    });
    const embed = card('Common opponents', { season, team: teams[0] })
      .setTitle(title)
      .setDescription(`**${shared.length}** shared opponent${shared.length === 1 ? '' : 's'}  ·  Record and average scoring margin`)
      .addFields(
        ...teams.map((team, i) => summary(team, shared.flatMap(group => group.meetings[i]))),
        ...listFields('Results by opponent', lines),
      )
      .setFooter({ text: 'Each team’s score comes first. All completed meetings count.' });
    return interaction.editReply({ embeds: [embed] });
  },
};
