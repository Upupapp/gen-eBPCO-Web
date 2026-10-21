import { deepLinkFor } from './topbar';

describe('deepLinkFor — where a notice opens', () => {
  it('opens an "Account to verify" notice on the accounts waiting for verification (067)', () => {
    expect(deepLinkFor({ type: 'citizen-verification-requested', deepLink: '/citizens' }))
      .toBe('/citizens?verification=pending');
  });

  it('leaves every other link as the server sent it', () => {
    expect(deepLinkFor({ type: 'access-requested', deepLink: '/access-requests' })).toBe('/access-requests');
    expect(deepLinkFor({ type: 'citizen-verification-requested', deepLink: '/citizens/abc' })).toBe('/citizens/abc');
    expect(deepLinkFor({ type: 'application-submitted', deepLink: null })).toBeNull();
  });
});
