/** Widget-config validation (pure; unit-tested). Mirrors server rules in
 * api/widget-config.js + public/widget.js merge behavior. */
const HEX_RE = /^#[0-9a-f]{6}$/i;
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9-]+\.)*[a-z0-9-]+\.[a-z]{2,}$/i;

export function validateWidgetConfig(cfg: { primary_color?: string; logo_url?: string }, domainsText: string, questionsText: string): string[] {
  const errs: string[] = [];
  if (cfg.primary_color && !HEX_RE.test(cfg.primary_color)) errs.push('Primary color must be a hex value like #7c3aed.');
  if (cfg.logo_url && !/^https:\/\//i.test(cfg.logo_url)) errs.push('Logo URL must start with https:// (the widget is embedded on secure pages).');
  const domains = domainsText.split('\n').map((s) => s.trim()).filter(Boolean);
  const bad = domains.filter((d) => !DOMAIN_RE.test(d));
  if (bad.length) errs.push(`These lines are not valid hostnames: ${bad.slice(0, 3).join(', ')}. Enter domains like yourshop.com (no scheme, no path).`);
  if (questionsText.split('\n').filter(Boolean).length > 6) errs.push('Suggested questions: maximum 6 lines (the widget shows at most 6).');
  return errs;
}
export { HEX_RE, DOMAIN_RE };
