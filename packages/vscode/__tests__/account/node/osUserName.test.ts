/** Pins the default collaborator name: the OS full name over the login, with fallbacks. */
import { readOsUserName } from '../../../src/account/node/osUserName';

describe('readOsUserName', () => {
  it('prefers the full name of the account over the login', () => {
    expect(readOsUserName({ platform: 'darwin', login: () => 'lucanasser', run: (command, args) => (command === 'id' && args[0] === '-F' ? 'Luca Nasser\n' : '') })).toBe('Luca Nasser');
    expect(readOsUserName({ platform: 'linux', login: () => 'ada', run: () => 'ada:x:1000:1000:Ada Lovelace,,,:/home/ada:/bin/bash\n' })).toBe('Ada Lovelace');
  });

  it('falls back to the login when no full name is set, and to a generic name without a login', () => {
    expect(readOsUserName({ platform: 'linux', login: () => 'ada', run: () => 'ada:x:1000:1000::/home/ada:/bin/bash' })).toBe('ada');
    expect(readOsUserName({ platform: 'darwin', login: () => 'ada', run: () => { throw new Error('no id'); } })).toBe('ada');
    expect(readOsUserName({ platform: 'win32', login: () => { throw new Error('no passwd entry'); }, run: () => '' })).toBe('LabShelf user');
  });
});
