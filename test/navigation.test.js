const test = require('node:test');
const assert = require('node:assert/strict');
const { MessageFlags } = require('discord.js');
const { loadCommands } = require('../utils/commands');
const { beginView, buttons, handleComponent } = require('../utils/navigation');
const { card, listFields } = require('../utils/cards');
const { isCommandEnabled } = require('../config/enabledCommands');

test('help covers the enabled slash commands and opens private copies for other readers', async () => {
  const commands = loadCommands();
  const help = commands.get('help');
  const views = [];
  const owner = { id: '123' };
  await help.execute({ user: owner, options: { getString: () => null }, reply: payload => views.push(payload) });
  const menu = views[0].components[0].toJSON().components[0];
  const found = new Set(['help']);
  for (const { value } of menu.options) {
    const event = {
      user: owner, customId: menu.custom_id, isStringSelectMenu: () => true,
      values: [value], update: payload => views.push(payload),
    };
    await handleComponent(event, commands);
    const view = views.at(-1);
    const embed = view.embeds[0].toJSON();
    assert(embed.description.length < 4096);
    assert.equal(view.components[0].toJSON().components[0].options.find(o => o.default).value, value);
    for (const [, command] of embed.description.matchAll(/`\/(\w+)/g)) found.add(command);
    await handleComponent({ ...event, user: { id: '456' }, reply(payload) {
      assert.equal(payload.flags, MessageFlags.Ephemeral);
      assert.equal(payload.components[0].toJSON().components[0].custom_id, 'nzcfl:help:456');
    } }, commands);
  }
  assert.deepEqual(found, new Set(commands.keys()));
  for (const [name, command] of commands) {
    assert.equal(command.data.toJSON().name, name);
    assert(isCommandEnabled(name));
  }
});

test('only the owner edits the original and buttons can only reach their listed views', async () => {
  const calls = [];
  const commands = new Map();
  for (const [group, current, key] of [['team', 'teamstats', 'WVU'], ['conference', 'standings', 'B1G']]) {
    const row = buttons(group, current, key, '123')[0].toJSON();
    assert.equal(row.components.filter(button => button.disabled).length, 1);
    for (const button of row.components) {
      const name = button.custom_id.split(':')[2];
      assert(isCommandEnabled(name));
      assert.equal(button.disabled, name === current);
      commands.set(name, { async execute(event, view) {
        const respond = await beginView(event, view);
        assert.equal(view.key, key);
        return respond({ embeds: [card('Example')] });
      } });
      for (const id of ['123', '456']) {
        calls.length = 0;
        await handleComponent({
          user: { id }, customId: button.custom_id, isButton: () => true,
          deferUpdate: () => calls.push('update'),
          deferReply: options => calls.push(options.flags),
          editReply: () => calls.push('render'),
        }, commands);
        assert.deepEqual(calls, [id === '123' ? 'update' : MessageFlags.Ephemeral, 'render']);
      }
    }
  }
  commands.set('loadweek', { execute: () => assert.fail('admin command reached') });
  await handleComponent({
    user: { id: '123' }, customId: 'nzcfl:team:loadweek:WVU:123', isButton: () => true,
    reply: payload => assert.equal(payload.flags, MessageFlags.Ephemeral),
  }, commands);

  const respond = await beginView({ deferUpdate() {}, followUp: message => message }, { update: true });
  assert.equal(respond('No matching school').flags, MessageFlags.Ephemeral);
});

test('school branding and long recruiting classes fit native Discord fields', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `**#${i + 1}**  Example Player  ·  OL#${i + 1} (42/78)`);
  const team = { colors: ['#005fa2'], imgURL: '//example.org/logo.png' };
  const embed = card('Recruiting', { season: 2064, team })
    .addFields(...listFields('Commits', lines)).toJSON();
  assert.equal(embed.color, 0x005fa2);
  assert.equal(embed.thumbnail.url, 'https://example.org/logo.png');
  assert.match(embed.author.name, /2064/);
  assert(embed.fields.length > 1);
  assert(embed.fields.every(field => field.value.length <= 1024));
  assert.equal(embed.fields.map(field => field.value).join('\n'), lines.join('\n'));
});
