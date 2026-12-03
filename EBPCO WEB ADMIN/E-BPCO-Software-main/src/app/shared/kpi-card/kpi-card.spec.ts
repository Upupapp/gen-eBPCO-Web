import { TestBed } from '@angular/core/testing';
import { KpiCard } from './kpi-card';
import { mix, rgb01 } from './kpi-art';

describe('KpiCard', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [KpiCard] }).compileComponents();
  });

  function render(inputs: Partial<{ [K in keyof KpiCard]: unknown }> = {}) {
    const fixture = TestBed.createComponent(KpiCard);
    fixture.componentRef.setInput('label', 'Total Applications');
    fixture.componentRef.setInput('value', '1,204');
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    fixture.detectChanges();
    return fixture;
  }

  const el = (fixture: { nativeElement: HTMLElement }, selector: string) =>
    fixture.nativeElement.querySelector(selector) as HTMLElement | null;

  it('renders label and value with a programmatic relationship between them', () => {
    const fixture = render();
    const label = el(fixture, '.kpi-label')!;
    const value = el(fixture, '.kpi-value')!;
    expect(label.textContent?.trim()).toBe('Total Applications');
    expect(value.textContent?.trim()).toBe('1,204');
    expect(label.id).toBeTruthy();
    expect(value.getAttribute('aria-describedby')).toBe(label.id);
  });

  it('marks the label with a coloured dot that is hidden from assistive technology', () => {
    const fixture = render({ tone: 'success' });
    const dot = el(fixture, '.kpi-label .kpi-dot')!;
    expect(dot).toBeTruthy();
    expect(dot.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders as a static, non-focusable div by default', () => {
    const fixture = render();
    expect(el(fixture, 'button.kpi-card')).toBeNull();
    const card = el(fixture, 'div.kpi-card')!;
    expect(card).toBeTruthy();
    expect(card.hasAttribute('tabindex')).toBe(false);
  });

  it('renders as a real button with an accessible name when interactive, and shows the nav arrow', () => {
    const fixture = render({ interactive: true, description: '46 in this stage' });
    const button = el(fixture, 'button.kpi-card') as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button.getAttribute('aria-label')).toBe('Total Applications, 1,204, 46 in this stage');
    expect(el(fixture, '.kpi-nav-arrow')).toBeTruthy();

    let emitted = 0;
    fixture.componentInstance.activated.subscribe(() => emitted++);
    button.click();
    expect(emitted).toBe(1);
  });

  it('never shows the nav arrow on a static, non-navigating card', () => {
    expect(el(render(), '.kpi-nav-arrow')).toBeNull();
  });

  it('lets an explicit ariaLabel override the computed accessible name', () => {
    const fixture = render({ interactive: true, ariaLabel: 'Open Zoning Evaluation' });
    expect(el(fixture, 'button.kpi-card')!.getAttribute('aria-label')).toBe('Open Zoning Evaluation');
  });

  it('draws the tonal illustration, hidden from assistive technology, with one colour filter', () => {
    const fixture = render({ tone: 'info', illustration: 'logs' });
    const art = el(fixture, 'app-kpi-art')!;
    expect(art).toBeTruthy();
    expect(art.getAttribute('aria-hidden')).toBe('true');
    const matrix = art.querySelector('feColorMatrix')!;
    // Recoloured to the info tone's ink, #1d4ed8.
    expect(matrix.getAttribute('values')).toContain('0.114');
    const group = art.querySelector('svg > g')!;
    const filter = art.querySelector('filter')!;
    expect(group.getAttribute('filter')).toBe(`url(#${filter.id})`);
  });

  it('gives every card its own filter id, so two cards never share one', () => {
    const a = el(render({ illustration: 'logs' }), 'filter')!;
    const b = el(render({ illustration: 'logs' }), 'filter')!;
    expect(a.id).not.toBe(b.id);
  });

  it('renders no illustration when none is given', () => {
    expect(el(render({ icon: 'logs' }), 'app-kpi-art')).toBeNull();
  });

  it('applies positive/negative trend classes independently of arrow direction', () => {
    const fixture = render({ trend: { label: '12.5%', direction: 'up', sentiment: 'negative' } });
    const trend = el(fixture, '.kpi-trend')!;
    expect(trend.classList.contains('negative')).toBe(true);
    expect(trend.classList.contains('positive')).toBe(false);
    expect(trend.textContent?.trim()).toContain('12.5%');
  });

  it('puts a trend and its comparison on the one line under the value', () => {
    const fixture = render({
      trend: { label: '+10', direction: 'up', sentiment: 'positive', comparison: 'vs last month' },
    });
    const line = el(fixture, '.kpi-line')!;
    expect(line.querySelector('.kpi-trend')).toBeTruthy();
    expect(line.textContent?.replace(/\s+/g, ' ').trim()).toBe('↗ +10 vs last month');
  });

  it('shows support on that line when there is no trend', () => {
    const fixture = render({ support: '68% of all applications' });
    expect(el(fixture, '.kpi-line')?.textContent?.trim()).toBe('68% of all applications');
  });

  it('does not print an explanatory note with no figure in it, but still reads it out', () => {
    const fixture = render({ support: 'All activity logged today' });
    expect(el(fixture, '.kpi-line')).toBeNull();
    expect(el(fixture, '.kpi-sr-only')?.textContent?.trim()).toBe('All activity logged today');
  });

  it('prefers the trend over support, so the card never grows a second line', () => {
    const fixture = render({
      trend: { label: '+18%', direction: 'up', sentiment: 'positive' },
      support: 'should not render',
    });
    expect(fixture.nativeElement.querySelectorAll('.kpi-line').length).toBe(1);
    expect(fixture.nativeElement.textContent).not.toContain('should not render');
  });

  it('renders no line at all when there is neither trend nor support', () => {
    expect(el(render(), '.kpi-line')).toBeNull();
  });

  it('does not print the description, but keeps it for assistive technology', () => {
    const fixture = render({ description: 'All Time' });
    const hidden = el(fixture, '.kpi-sr-only')!;
    expect(hidden.textContent?.trim()).toBe('All Time');
    expect(el(fixture, '.kpi-line')).toBeNull();
  });

  it('applies the compact density class and skips the illustration entirely', () => {
    const fixture = render({
      density: 'compact',
      icon: 'logs',
      illustration: 'logs',
      description: 'All Time',
    });
    expect(el(fixture, '.kpi-card')?.className).toContain('density-compact');
    expect(el(fixture, 'app-kpi-art')).toBeNull();
    expect(el(fixture, '.kpi-icon app-icon')).toBeTruthy();
    expect(el(fixture, '.kpi-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(el(fixture, '.kpi-caption')?.textContent?.trim()).toBe('All Time');
  });

  it('renders a unit as a secondary suffix next to the value, and folds it into the accessible name', () => {
    const fixture = render({ value: '3.6', unit: 'days', interactive: true });
    const value = el(fixture, '.kpi-value')!;
    expect(value.querySelector('.kpi-unit')?.textContent?.trim()).toBe('days');
    expect(value.textContent?.replace(/\s+/g, ' ').trim()).toBe('3.6 days');
    expect(el(fixture, 'button.kpi-card')!.getAttribute('aria-label')).toBe(
      'Total Applications, 3.6 days',
    );
  });

  it('omits the unit span entirely when no unit is given', () => {
    expect(el(render(), '.kpi-unit')).toBeNull();
  });

  it('sets the card tint and dot colour from its tone', () => {
    const card = el(render({ tone: 'danger' }), '.kpi-card')!;
    expect(card.style.getPropertyValue('--kpi-soft')).toBe('#fee2e2');
    expect(card.style.getPropertyValue('--kpi-mid')).toBe('#dc2626');
  });
});

describe('kpi-art colour helpers', () => {
  it('reads a hex colour into 0–1 channels', () => {
    expect(rgb01('#ff0000')).toEqual([1, 0, 0]);
  });

  it('falls back to navy for anything that is not a hex colour', () => {
    expect(rgb01('red').map((v) => Math.round(v * 255))).toEqual([15, 39, 71]);
  });

  it('mixes toward another colour', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#1f4e8c', '#ffffff', 0)).toBe('#1f4e8c');
  });
});
