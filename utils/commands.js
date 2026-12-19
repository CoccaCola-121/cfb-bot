const fs = require('node:fs');
const path = require('node:path');
const { isCommandEnabled } = require('../config/enabledCommands');

function loadCommands() {
  const dir = path.join(__dirname, '..', 'commands');
  const commands = new Map();
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.js') || !isCommandEnabled(path.basename(file, '.js'))) continue;
    const command = require(path.join(dir, file));
    const name = command.data?.name;
    if (isCommandEnabled(name) && command.execute) commands.set(name, command);
  }
  return commands;
}

module.exports = { loadCommands };
