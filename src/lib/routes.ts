// Single source of truth for the app's URL mount point.
// The app is physically mounted at src/app/clic-chat-hkulaw and proxied under
// this path on a shared domain. Next's `basePath` is NOT usable here (Azure SWA
// hybrid rejects it at deploy time), so pages/APIs come from the physical mount
// while only the `_next` asset URLs are prefixed (see assetPrefix in
// next.config.ts). Public assets therefore live under public/clic-chat-hkulaw.
export const APP_BASE_PATH = "/clic-chat-hkulaw";

export const routes = {
  home: APP_BASE_PATH,
  chat: `${APP_BASE_PATH}/c`,
  chatCp: `${APP_BASE_PATH}/cp`,
  apiChat: `${APP_BASE_PATH}/api/chat`,
  apiChatCp: `${APP_BASE_PATH}/api/chat/cp`,
  apiClicSearch: `${APP_BASE_PATH}/api/clic/search`,
} as const;

/** Brand link target. CP stays on the CP chat; every other path keeps the existing home URL. */
export function chatHomeForPath(pathname: string): string {
  if (pathname === routes.chatCp || pathname.startsWith(`${routes.chatCp}/`)) return routes.chatCp;
  return routes.home;
}

// Prefix a mount-relative path (e.g. a public asset) with APP_BASE_PATH.
export const absolutePath = (path: string) => `${APP_BASE_PATH}${path}`;
