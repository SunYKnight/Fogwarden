import { describe, expect, it } from 'vitest';
import { defaultSettings, type Settings } from '@/core/model';
import { MemoryStorage } from './memoryStorage';
import { Repository } from './repository';

const SECRET = 's'.repeat(64);
const DM_KEY = 'd'.repeat(64);

/** A version 15 settings file as older apps wrote it, secrets included. */
function oldFile(dmRemote = { enabled: false, rotation: 0 }, secret = SECRET, dmKey = DM_KEY): string {
  const settings = defaultSettings();
  return JSON.stringify({
    ...settings,
    version: 15,
    remote: { ...settings.remote, url: 'https://relay.example.org', dmKey },
    playerLinks: { secret, rotations: { party: 2 } },
    dmRemote,
  });
}

function dataFolder(settingsJson: string, storage = new MemoryStorage()): MemoryStorage {
  storage.files.data.set('settings.json', settingsJson);
  return storage;
}

const stored = (storage: MemoryStorage) => storage.files.data.get('settings.json') as string;

function expectNoSecretsIn(storage: MemoryStorage): void {
  for (const text of [...storage.files.data.values()].map(String)) {
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(DM_KEY);
    expect(text).not.toMatch(/"(secret|dmKey)"/);
  }
}

const withKeys = (settings: Settings): Settings => ({
  ...settings,
  remote: { ...settings.remote, dmKey: DM_KEY },
  playerLinks: { ...settings.playerLinks, secret: SECRET },
});

describe('secrets of the settings', () => {
  it('moves them out of an old settings file and keeps links and key that never leaked', async () => {
    const storage = dataFolder(oldFile());
    const repository = new Repository(storage);
    const settings = await repository.loadSettings();
    expect(settings.playerLinks).toEqual({ secret: SECRET, rotations: { party: 2 } });
    expect(settings.remote).toMatchObject({ url: 'https://relay.example.org', dmKey: DM_KEY });
    expect(repository.secretsNotice).toBeNull();
    expectNoSecretsIn(storage);
    expect(await new Repository(storage).loadSettings()).toEqual(settings);
  });

  it.each([
    { enabled: true, rotation: 0 },
    { enabled: false, rotation: 1 },
  ])('drops the link secret and tells the DM once after a DM link was in use (%o)', async (dmRemote) => {
    const storage = dataFolder(oldFile(dmRemote));
    const repository = new Repository(storage);
    const settings = await repository.loadSettings();
    // Empty: the app creates a new one on the next use.
    expect(settings.playerLinks.secret).toBe('');
    expect(settings.remote.dmKey).toBe(DM_KEY);
    expect(repository.secretsNotice).toMatch(/player links changed.*server setup again/s);
    expectNoSecretsIn(storage);

    const restarted = new Repository(storage);
    await restarted.loadSettings();
    expect(restarted.secretsNotice).toBeNull();
  });

  it('speaks only of the player links when no online server was set up', async () => {
    const repository = new Repository(dataFolder(oldFile({ enabled: true, rotation: 0 }, SECRET, '')));
    await repository.loadSettings();
    expect(repository.secretsNotice).toMatch(/player links changed/);
    expect(repository.secretsNotice).not.toMatch(/setup/);
  });

  it('never writes them into the data folder, and stays with this computer when the folder changes', async () => {
    const storage = new MemoryStorage();
    const repository = new Repository(storage);
    await repository.saveSettings(withKeys(await repository.loadSettings()));
    expectNoSecretsIn(storage);

    dataFolder(oldFile(undefined, 'x'.repeat(64), 'y'.repeat(64)), storage);
    const switched = await new Repository(storage).loadSettings();
    expect(switched).toEqual(withKeys(switched));
    expect(stored(storage)).not.toMatch(/xxx|yyy/);
  });

  it('never overwrites an unreadable secrets file, nor drops the secrets an old settings file still holds', async () => {
    const file = oldFile();
    const storage = dataFolder(file);
    storage.secretsText = '{ damaged';
    const repository = new Repository(storage);
    const settings = await repository.loadSettings();
    expect(settings.playerLinks.secret).toBe(SECRET);
    expect(repository.secretsNotice).toMatch(/cannot be read.*memory:\/\/secrets/s);
    await expect(repository.saveSettings({ ...settings, tokenStandees: false })).rejects.toThrow(/not saved/);
    expect(storage.secretsText).toBe('{ damaged');
    expect(stored(storage)).toBe(file);

    storage.secretsText = null;
    await repository.loadSettings();
    await repository.saveSettings({ ...settings, tokenStandees: false });
    expectNoSecretsIn(storage);
    expect((await new Repository(storage).loadSettings()).remote.dmKey).toBe(DM_KEY);
  });

  it('gives a window without access to them the settings alone', async () => {
    const storage = dataFolder(oldFile());
    const settings = await new Repository(storage).readSettings();
    expect(settings.remote).toMatchObject({ url: 'https://relay.example.org', dmKey: '' });
    expect(settings.playerLinks.secret).toBe('');
    expect(stored(storage)).toBe(oldFile());
  });
});
