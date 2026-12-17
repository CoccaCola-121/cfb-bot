// Membership and records come from the loaded Football GM export. Keep
// older abbreviations readable while Discord uses the current league names.
const CONFERENCE_CHOICES = [
  'ACC', 'B1G', 'B12', 'PAC', 'SEC', 'MWC', 'MAC', 'C-USA', 'AAC', 'SBC',
].map(value => ({ name: value, value }));

const POWER_CONFS = new Set(['ACC', 'B1G', 'B12', 'PAC', 'SEC']);

function getConferenceAbbrevFromName(name) {
  const key = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(acc|atlanticcoast)/.test(key)) return 'ACC';
  if (/^(b1g|bigten|big10)/.test(key)) return 'B1G';
  if (/^(b12|big12|bigtwelve|bigxii)/.test(key)) return 'B12';
  if (/^(pac|p12|pcc)/.test(key)) return 'PAC';
  if (/^(sec|southeastern)/.test(key)) return 'SEC';
  if (/^(mw|mountainwest)/.test(key)) return 'MWC';
  if (/^(mac|midamerican)/.test(key)) return 'MAC';
  if (/^(cusa|conferenceusa)/.test(key)) return 'C-USA';
  if (/^(aac|americanathletic)/.test(key)) return 'AAC';
  if (/^(sb|sun)/.test(key)) return 'SBC';
  if (key.includes('independent')) return 'Independents';
  return String(name || 'Unknown').trim();
}

module.exports = { CONFERENCE_CHOICES, POWER_CONFS, getConferenceAbbrevFromName };
