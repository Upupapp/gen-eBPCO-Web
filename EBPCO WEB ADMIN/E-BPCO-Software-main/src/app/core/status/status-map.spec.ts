import {
  BUNDLED_STATUS_MAP, choiceLabel, choiceOptions, resetStatusMap, statusLabel, statusTone, useStatusMap,
} from './status-map';

describe('One status key -> label -> colour map (GET /public/status-map)', () => {
  afterEach(() => resetStatusMap());

  it('reads the bundled copy until the server answers', () => {
    expect(statusLabel('verification', 'rejected')).toBe('ID not accepted');
    expect(statusTone('verification', 'rejected')).toBe('tone-red');
    expect(statusTone('application', 'Expired')).toBe('tone-red');
    expect(statusTone('application', 'Revision Required')).toBe('tone-amber');
    expect(statusLabel('payment', 'Rejected')).toBe('Rejected');
    expect(choiceLabel('receiveBy', 'pickup')).toBe('Pick up at the office');
  });

  it('reads an unknown key as itself, grey, and nothing as "—"', () => {
    expect(statusLabel('application', 'Something New')).toBe('Something New');
    expect(statusTone('application', 'Something New')).toBe('tone-grey');
    expect(statusLabel('payment', null)).toBe('—');
  });

  it('takes the server\'s entries and keeps the bundled ones it leaves out', () => {
    expect(useStatusMap({
      families: { application: { Draft: { label: 'Draft', colour: 'blue' }, Bad: { label: 'x', colour: 'pink' } } },
      choices: { civilStatus: { Single: 'Single' } },
    })).toBe(true);
    expect(statusTone('application', 'Draft')).toBe('tone-blue');
    expect(statusLabel('application', 'Bad')).toBe('Bad');
    expect(statusTone('application', 'Approved')).toBe('tone-green');
    expect(statusLabel('verification', 'rejected')).toBe('ID not accepted');
    expect(choiceOptions('civilStatus').length).toBe(Object.keys(BUNDLED_STATUS_MAP.choices['civilStatus']!).length);
  });

  it('ignores an answer with nothing usable (an older API, a 404 page)', () => {
    expect(useStatusMap('<html>Not found</html>')).toBe(false);
    expect(useStatusMap(null)).toBe(false);
    expect(statusTone('application', 'Draft')).toBe('tone-grey');
  });
});
