// ============================================================
//  commands/help.js
// ============================================================

const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, MessageFlags } = require('discord.js');
const { card, palette } = require('../utils/cards');

const sections = {
  personalize: {
    title: 'Set up your coach',
    summary: 'Link a coach or adjust a season record.',
    lines: [
      ['iam coach:<name>', 'Link your Discord account. Team commands will follow your coaching moves.'],
      ['iam', 'Check your current link.'],
      ['iam clear:true', 'Unlink your coach.'],
      ['recordupdate', 'Review your record changes.'],
      ['recordupdate year:<yr> wins:<n> losses:<n> team:<team>', 'Correct a season after a midyear move.'],
      ['recordupdate year:<yr> clear:true', 'Remove one correction. Omit the year to remove all corrections.'],
    ],
  },
  stats: {
    title: 'Stats and standings',
    summary: 'Teams, players, schedules and the conference race.',
    lines: [
      ['teamstats [team]', 'Record, SOS, SOR, national stat ranks and recruiting.'],
      ['resume [team]', 'Strength of schedule and record, wins over the current Top 25 and losses to teams below .500.'],
      ['teamschedule [team] [year]', 'Results and upcoming games, including past and future seasons.'],
      ['boxscore [team] [week]', 'Game leaders and the final score.'],
      ['injuries [team]', 'Injuries, redshirts and depth chart roles.'],
      ['compareteams <team1> <team2>', 'Compare SOS, SOR, team stats and playmakers side by side.'],
      ['commonopponents <team1> [team2] …', 'Compare teams against opponents they all played. Paste a comma-separated list or enter one school to use your coach link.'],
      ['standings [conference]', 'See the race for the top two spots.'],
      ['confoverview [conference]', 'Conference leaders and averages.'],
      ['clinchscenarios [conference]', 'See who can lock up a championship berth.'],
      ['teamleaderboards <stat>', 'Top 10 in offense, defense, strength of schedule (SOS) or strength of record (SOR).'],
      ['playerleaders <stat>', 'Individual stat leaders.'],
      ['playerpage <player> [team]', 'Profile, ratings and season stats.'],
      ['proghistory <player> [team]', 'Year-by-year rating changes.'],
    ],
  },
  coaches: {
    title: 'Coach profiles',
    summary: 'Career records, contract details and championships.',
    lines: [
      ['coachstats', 'Open your linked coach’s résumé.'],
      ['coachstats name:<coach or school>', 'Find an active coach by name or team.'],
      ['teamhistory [team] [sort]', 'Browse coaching eras at a school.'],
    ],
  },
  history: {
    title: 'History and rivalries',
    summary: 'Head-to-head results, streaks and program history.',
    lines: [
      ['h2h opponent:<team or coach> [as]', 'Series record, streak and last five meetings.'],
      ['streaks [vs] [as] [active]', 'See active streaks. Choose active:no for all-time streaks.'],
      ['familytree [as]', 'Your strongest and toughest matchups.'],
      ['teamhistory [team] [sort]', 'Coaching eras and championship years.'],
    ],
  },
  recruiting: {
    title: 'Recruiting',
    summary: 'Commitments, ratings, priorities and school fits.',
    lines: [
      ['recruitingclass [team]', 'Class rank, star counts and commitments.'],
      ['toprecruits [position] [year]', 'Top prospects and their destinations.'],
      ['crootpage <player>', 'A recruit’s priorities and best fits.'],
      ['crootsearch <value1> [value2] [value3]', 'Uncommitted recruits who share your priorities.'],
      ['compatiblecroots [team] [position]', 'Find prospects who fit your program.'],
      ['compatibleteams <player> <teams>', 'Compare schools from a comma-separated list.'],
      ['playerpage <player> team:DP', 'Look up a draft prospect’s ratings.'],
    ],
  },
  rankings: {
    title: 'Rankings',
    summary: 'The current poll, historical rankings and school values.',
    lines: [
      ['rankings [limit]', 'Current Top 25. Pick a limit to shorten the list.'],
      ['rankingstats [team]', 'Peak rank, streaks and weeks in the poll.'],
      ['valueboard [category] [team] [conference]', 'Compare school values or inspect one program.'],
    ],
  },
  mods: {
    title: 'League administration',
    summary: 'Weekly exports, saved files and season mode.',
    lines: [
      ['loadweek [jsonfile] [url] [label]', 'Import a weekly export. Omit the source to check the export channel.'],
      ['datafiles', 'Inspect saved exports and the sheet cache.'],
      ['seasonmode status', 'Anyone can check which source is active.'],
      ['seasonmode set mode:<mode>', 'Choose live, offseason or automatic mode.'],
    ],
  },
};

const CATEGORY_CHOICES = [
  { name: 'Overview', value: 'overview' },
  { name: 'Personalize', value: 'personalize' },
  { name: 'Stats', value: 'stats' },
  { name: 'Coaches', value: 'coaches' },
  { name: 'History', value: 'history' },
  { name: 'Recruiting', value: 'recruiting' },
  { name: 'Rankings', value: 'rankings' },
  { name: 'Mod Tools', value: 'mods' },
];

function helpView(key, owner) {
  const current = Object.hasOwn(sections, key) ? sections[key] : null;
  const embed = card('Command guide', { color: current ? palette.gold : palette.red });
  if (current) {
    embed.setTitle(current.title)
      .setDescription(current.lines.map(([usage, note]) => `\`/${usage}\`\n${note}`).join('\n\n'))
      .setFooter({ text: '<required>  •  [optional]  •  Leave team blank to use your coach link' });
  } else {
    embed.setTitle('NZCFL playbook')
      .setDescription('Start with `/iam coach:<name>` to use your school as the default.')
      .addFields(
        { name: 'Your team', value: '`/teamstats`  ·  Stats, schedule, résumé, recruiting and injuries' },
        { name: 'Game week', value: '`/standings`  ·  Conference leaders and clinch scenarios\n`/boxscore`  ·  Your latest final and game leaders' },
        { name: 'On the trail', value: '`/compatiblecroots`  ·  Best available fits for your school' },
      )
      .setFooter({ text: 'Choose a section below to see every option.' });
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(`nzcfl:help:${owner}`)
    .setPlaceholder('Browse commands')
    .addOptions(CATEGORY_CHOICES.map(({ name, value }) => ({
      label: name, value, default: value === key,
      description: sections[value]?.summary || 'Quick start and frequently used commands.',
    })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Get help for the bot')
    .addStringOption((opt) =>
      opt
        .setName('category')
        .setDescription('Pick one help category')
        .setRequired(false)
        .addChoices(...CATEGORY_CHOICES)
    ),

  async execute(interaction) {
    const category = interaction.options.getString('category') || 'overview';
    return interaction.reply(helpView(category, interaction.user.id));
  },

  async select(interaction, update) {
    const view = helpView(interaction.values[0], interaction.user.id);
    if (update) return interaction.update(view);
    return interaction.reply({ ...view, flags: MessageFlags.Ephemeral });
  },
};
