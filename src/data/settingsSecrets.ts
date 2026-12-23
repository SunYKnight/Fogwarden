import { z } from 'zod';
import { secretsSchema, type Secrets, type Settings, type SettingsFile } from '@/core/model';

export function noSecrets(): Secrets {
  return { schema: 'secrets', version: 1, linkSecret: '', dmKey: '' };
}

export function hasSecrets({ linkSecret, dmKey }: Secrets): boolean {
  return linkSecret !== '' || dmKey !== '';
}

/** The secrets file's text; empty before the first write. Throws for a damaged or newer file. */
export function parseSecrets(text: string | null): Secrets {
  return text === null ? noSecrets() : secretsSchema.parse(JSON.parse(text));
}

export function secretsOf(settings: Settings): Secrets {
  return { ...noSecrets(), linkSecret: settings.playerLinks.secret, dmKey: settings.remote.dmKey };
}

export function withSecrets(file: SettingsFile, { linkSecret, dmKey }: Secrets): Settings {
  return {
    ...file,
    remote: { ...file.remote, dmKey },
    playerLinks: { ...file.playerLinks, secret: linkSecret },
  };
}

const heldSchema = z.object({
  remote: z.object({ dmKey: z.string().default('') }).default({ dmKey: '' }),
  playerLinks: z.object({ secret: z.string().default('') }).default({ secret: '' }),
  dmRemote: z
    .object({ enabled: z.boolean(), rotation: z.number() })
    .transform(({ enabled, rotation }) => enabled || rotation > 0)
    .default(false),
});

/** Secrets still in a `settings.json`, as versions before 16 stored them. */
export interface HeldSecrets {
  secrets: Secrets;
  /** The DM link was in use, so whoever had it may have read the file. */
  exposed: boolean;
}

export function heldSecrets(rawSettings: unknown): HeldSecrets {
  const { remote, playerLinks, dmRemote } = heldSchema.parse(rawSettings);
  return { secrets: { ...noSecrets(), linkSecret: playerLinks.secret, dmKey: remote.dmKey }, exposed: dmRemote };
}

/**
 * This computer's secrets after taking over those an old settings file held. Its own win over the file's, which
 * may come from another computer. An exposed link secret goes: the app creates a new one on the next use. An
 * exposed DM key stays until the relay gets another one, as online play stops without it.
 */
export function takeOver(own: Secrets, held: HeldSecrets): { secrets: Secrets; notice: string | null } {
  const linkSecret = own.linkSecret || held.secrets.linkSecret;
  const dmKey = own.dmKey || held.secrets.dmKey;
  const linksExposed = held.exposed && linkSecret !== '' && linkSecret === held.secrets.linkSecret;
  const keyExposed = held.exposed && dmKey !== '' && dmKey === held.secrets.dmKey;
  const notice = [
    linksExposed &&
      'Your player links changed; please hand out the new ones. A device that used the DM link could have read the ' +
        'key behind the old links, so they no longer work.',
    keyExposed &&
      'That device could also have read the DM key of your online server. Run the server setup again with "New DM ' +
        'key" ticked (Settings > Players > Online > Set up a server).',
  ].filter((text) => text !== false);
  return {
    secrets: { ...noSecrets(), linkSecret: linksExposed ? '' : linkSecret, dmKey },
    notice: notice.length > 0 ? notice.join(' ') : null,
  };
}
