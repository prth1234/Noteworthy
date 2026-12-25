/// <reference types="vite/client" />

declare const __NOTEWORTHY_NATIVE_BUILD__: boolean;
declare const __NOTEWORTHY_NATIVE_GOOGLE_SECRET__: string;

declare module "virtual:release-note-background" {
  const url: string;
  export default url;
}
