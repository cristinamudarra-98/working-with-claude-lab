const fs = require('fs');
const path = require('path');
const { loadApp, requireApp, APP_PATH } = require('./setup/loadApp');

const CSS_PATH = path.join(path.dirname(APP_PATH), 'style.css');
const THEME_KEY = 'ops-dashboard.theme';
const HEX = /#[0-9a-f]{3,8}\b/gi;

function theme() {
  return document.documentElement.getAttribute('data-theme');
}

function toggle() {
  return document.getElementById('theme-toggle');
}

function readCss() {
  return fs.readFileSync(CSS_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Top-level CSS rules as { selector, body }. The stylesheet has no nested blocks. */
function cssRules(css) {
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(css)) !== null) {
    rules.push({ selector: match[1].trim(), body: match[2] });
  }
  return rules;
}

function isThemeBlock(selector) {
  return /:root|\[data-theme/.test(selector);
}

function variableNames(body) {
  return (body.match(/--[\w-]+(?=\s*:)/g) || []).sort();
}

beforeEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  delete window.matchMedia;
});

describe('AC-1: theme toggle in the header', () => {
  test('#theme-toggle is a plain button inside the header', async () => {
    const { document, api } = await loadApp();
    const button = toggle();
    expect(button).not.toBeNull();
    expect(document.getElementById('app-header').contains(button)).toBe(true);
    expect(button.getAttribute('type')).toBe('button');

    const kpiCalls = api.calls.filter((c) => c.path === '/api/kpis').length;
    button.click();
    expect(api.calls.filter((c) => c.path === '/api/kpis')).toHaveLength(kpiCalls);
  });

  test('clicking switches dark -> light -> dark', async () => {
    await loadApp();
    expect(theme()).toBe('dark');
    toggle().click();
    expect(theme()).toBe('light');
    toggle().click();
    expect(theme()).toBe('dark');
  });

  test('the label announces the theme you will get', async () => {
    await loadApp();
    expect(toggle().textContent).toContain('Light theme');
    expect(toggle().getAttribute('aria-label')).toBe('Switch to light theme');
    toggle().click();
    expect(toggle().textContent).toContain('Dark theme');
    expect(toggle().getAttribute('aria-label')).toBe('Switch to dark theme');
  });
});

describe('AC-2: colours live in CSS variables only', () => {
  test('app.js contains no hex colours', () => {
    const js = fs.readFileSync(APP_PATH, 'utf8');
    expect(js.match(HEX)).toBeNull();
  });

  test('style.css has hex colours only inside the theme blocks, and both themes define the same variables', () => {
    const rules = cssRules(readCss());
    const outside = rules.filter((r) => !isThemeBlock(r.selector) && /#[0-9a-f]{3,8}\b/i.test(r.body));
    expect(outside.map((r) => r.selector)).toEqual([]);

    const dark = rules.find((r) => /\[data-theme="dark"\]/.test(r.selector));
    const light = rules.find((r) => /\[data-theme="light"\]/.test(r.selector));
    expect(dark).toBeDefined();
    expect(light).toBeDefined();
    expect(variableNames(dark.body).length).toBeGreaterThan(0);
    expect(variableNames(light.body)).toEqual(variableNames(dark.body));

    const chartRules = rules.filter((r) => r.selector.startsWith('.chart-svg .'));
    expect(chartRules.length).toBeGreaterThan(0);
    for (const rule of chartRules.filter((r) => /fill/.test(r.body))) {
      expect(rule.body).toMatch(/fill:\s*var\(--/);
    }
  });

  test('the theme survives a chart re-render and the bars keep their classes', async () => {
    const { app } = await loadApp();
    toggle().click();
    await app.selectPreset(7);
    expect(theme()).toBe('light');
    const kessler = document.querySelector('#chart-on-time [data-carrier="Kessler Logistics"] rect.bar');
    expect(kessler.classList.contains('warn')).toBe(true);
    expect(document.querySelectorAll('#chart-tickets rect.bar')).toHaveLength(5);
  });
});

describe('AC-3: the choice is persisted', () => {
  test('clicking stores the theme in localStorage', async () => {
    await loadApp();
    toggle().click();
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    toggle().click();
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  test('a stored theme is restored on load', async () => {
    localStorage.setItem(THEME_KEY, 'light');
    await loadApp();
    expect(theme()).toBe('light');
    expect(toggle().textContent).toContain('Dark theme');
  });

  test('a broken localStorage does not break the app', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const { document } = await loadApp();
    expect(theme()).toBe('dark');
    expect(document.querySelector('#kpi-on-time .kpi-value').textContent).toBe('93.7%');
    toggle().click();
    expect(theme()).toBe('light');
  });
});

describe('AC-4: dark by default, ignoring the OS', () => {
  test('with nothing stored and the OS asking for light, the dashboard starts dark', async () => {
    window.matchMedia = jest.fn((query) => ({
      matches: /prefers-color-scheme:\s*light/.test(query),
      media: query,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {}
    }));
    await loadApp();
    expect(theme()).toBe('dark');
    expect(toggle().textContent).toContain('Light theme');
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
    expect(window.matchMedia).not.toHaveBeenCalled();
  });

  test('an invalid stored value falls back to dark', async () => {
    localStorage.setItem(THEME_KEY, 'purple');
    await loadApp();
    expect(theme()).toBe('dark');
  });

  test('resolveTheme returns dark unless a valid theme is given', () => {
    const { resolveTheme } = requireApp();
    expect(resolveTheme(null)).toBe('dark');
    expect(resolveTheme(undefined)).toBe('dark');
    expect(resolveTheme('purple')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });

  test('neither style.css nor app.js reads prefers-color-scheme', () => {
    expect(fs.readFileSync(CSS_PATH, 'utf8')).not.toMatch(/prefers-color-scheme/);
    expect(fs.readFileSync(APP_PATH, 'utf8')).not.toMatch(/prefers-color-scheme|matchMedia/);
  });
});

describe('nextTheme', () => {
  test('flips between light and dark', () => {
    const { nextTheme } = requireApp();
    expect(nextTheme('dark')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
  });
});
