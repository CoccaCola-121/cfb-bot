const { EmbedBuilder } = require('discord.js');
const { getTeamColor, getTeamLogoUrl, getConferenceColor, getConferenceLogoUrl } = require('./data');

// RecruitHQ's league colors. School and conference cards use their own identity.
const palette = { red: 0xcb303e, gold: 0xefc55c, green: 0x4c8058 };

function card(section, { season, team, league, conference, color = palette.red } = {}) {
  const heading = ['NZCFL', season, section].filter(Boolean).join('  •  ');
  const embed = new EmbedBuilder().setAuthor({ name: heading });
  const logo = conference ? getConferenceLogoUrl(league, conference) : getTeamLogoUrl(team);
  if (logo) embed.setThumbnail(logo);
  return embed.setColor(conference ? getConferenceColor(league, conference) : getTeamColor(team, color));
}

function rankTag(rank) {
  return `\`${String(rank).padStart(2)}\``;
}

function strengthLine(ranks) {
  const display = rank => rank ? `**#${rank}**` : '—';
  return `SOS ${display(ranks?.sos)}  ·  SOR ${display(ranks?.sor)}`;
}

// Split on complete rows. A long class can fill several Discord fields.
function listFields(name, lines, empty = '—') {
  const fields = [];
  let value = '';
  for (const line of lines) {
    const row = line.length > 1024 ? line.slice(0, 1023) + '…' : line;
    if (value && value.length + row.length + 1 > 1024) {
      fields.push({ name, value });
      name = fields[0].name + ' (continued)';
      value = '';
    }
    value += (value ? '\n' : '') + row;
  }
  fields.push({ name, value: value || empty });
  return fields;
}

module.exports = { card, palette, rankTag, strengthLine, listFields };
