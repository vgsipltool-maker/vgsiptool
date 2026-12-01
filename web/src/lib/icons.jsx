import ICONS from '../legacy/icons.json';

/* The icon paths are the ones used by the existing page (extracted from its running ICONS table into src/legacy/icons.json
   by scripts/extract-legacy.mjs). They are trusted static strings from this code base, never user data. */
export function Icon({ name, size, className }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" width={size} height={size} className={className} dangerouslySetInnerHTML={{ __html: ICONS[name] || '' }} />
  );
}
export const hasIcon = (name) => Object.prototype.hasOwnProperty.call(ICONS, name);
