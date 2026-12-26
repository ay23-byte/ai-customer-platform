import { createContext, useContext } from 'react';
import type { Go } from '../App';

/** Lets deeply-nested components (Team, Settings) navigate with URL params
 * exactly like the shell does. Provided once around the shell in App.tsx. */
export const GoContext = createContext<Go | null>(null);

export function useRouterGo(): Go {
  const go = useContext(GoContext);
  return go || ((view: string) => { window.location.hash = ''; void view; });
}
