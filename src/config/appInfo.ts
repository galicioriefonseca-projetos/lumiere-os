declare const __APP_BUILD_ID__: string | undefined;

export const APP_INFO = {
  name: import.meta.env.VITE_APP_NAME || 'LumièreOS',
  version: import.meta.env.VITE_APP_VERSION || '1.6.0-rc.1',
  buildId:
    typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__
      ? __APP_BUILD_ID__
      : import.meta.env.VITE_APP_VERSION || '1.6.0-rc.1',
  company: import.meta.env.VITE_COMPANY_NAME || 'LumièreOS',
  website: import.meta.env.VITE_COMPANY_WEBSITE || 'https://lumiereos.com.br',
  supportEmail: import.meta.env.VITE_SUPPORT_EMAIL || 'suporte@lumiereos.com.br',
  releaseDate: import.meta.env.VITE_RELEASE_DATE || '2026-07-15',
};
