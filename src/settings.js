const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  outputDir: null,
  lastUrl: ''
};

/**
 * Tiny JSON-file backed key/value settings store.
 */
class Settings {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { ...DEFAULTS };
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      Object.assign(this.data, JSON.parse(raw));
    } catch (_) {
      // First run or corrupt file: start from defaults.
    }
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2));
    } catch (err) {
      console.error('Failed to save settings:', err);
    }
  }
}

module.exports = { Settings };
