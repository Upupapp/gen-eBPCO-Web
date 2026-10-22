import { deepLinkFor } from './topbar';

describe('deepLinkFor — where a notice opens', () => {
  it('opens an "Account to verify" notice on the accounts waiting for verification (067)', () => {
    expect(deepLinkFor({ type: 'citizen-verification-requested', deepLink: '/citizens' }))
      .toBe('/citizens?verification=pending');
  });

  it('opens an "Earlier permit claimed" notice on the claims waiting for a decision (069)', () => {
    expect(deepLinkFor({ type: 'record-claimed', deepLink: '/citizens' })).toBe('/citizens?view=claims');
  });

  it('leaves every other link as the server sent it', () => {
    expect(deepLinkFor({ type: 'access-requested', deepLink: '/access-requests' })).toBe('/access-requests');
    expect(deepLinkFor({ type: 'citizen-verification-requested', deepLink: '/citizens/abc' })).toBe('/citizens/abc');
    expect(deepLinkFor({ type: 'application-submitted', deepLink: null })).toBeNull();
  });
});
