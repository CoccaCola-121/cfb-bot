const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');

const views = {
  team: { teamstats: 'Stats', teamschedule: 'Schedule', resume: 'Résumé', recruitingclass: 'Recruiting', injuries: 'Injuries' },
  conference: { standings: 'Standings', confoverview: 'Overview', clinchscenarios: 'Clinch scenarios' },
};

function buttons(group, selected, key, owner) {
  const row = new ActionRowBuilder();
  for (const [name, label] of Object.entries(views[group])) {
    row.addComponents(new ButtonBuilder()
      .setCustomId(`nzcfl:${group}:${name}:${key}:${owner}`)
      .setLabel(label)
      .setStyle(selected === name ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(selected === name));
  }
  return [row];
}

// No collectors or session state. Only the original requester can replace
// a shared card. Other readers can navigate a private copy of their own.
async function beginView(interaction, navigation) {
  if (navigation?.update) await interaction.deferUpdate();
  else if (navigation) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  else await interaction.deferReply();

  return payload => {
    if (navigation?.update && typeof payload === 'string') {
      return interaction.followUp({ content: payload, flags: MessageFlags.Ephemeral });
    }
    return interaction.editReply(payload);
  };
}

async function handleComponent(interaction, commands) {
  const [prefix, group, name, key, owner] = interaction.customId.split(':');
  if (prefix !== 'nzcfl') return;
  if (group === 'help' && interaction.isStringSelectMenu()) {
    return commands.get('help').select(interaction, name === interaction.user.id);
  }
  // Never dispatch arbitrary command IDs (in particular, admin commands).
  if (interaction.isButton() && Object.hasOwn(views, group) && Object.hasOwn(views[group], name)
      && commands.has(name) && key && owner) {
    return commands.get(name).execute(interaction, { key, update: owner === interaction.user.id });
  }
  return interaction.reply({ content: 'This view is unavailable. Open a fresh card with /help.', flags: MessageFlags.Ephemeral });
}

module.exports = { buttons, beginView, handleComponent };
