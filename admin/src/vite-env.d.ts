/// <reference types="vite/client" />

interface ImportMetaEnv {
    /** Origine delle API. Vuota = stessa origine (produzione ELEFIX). */
    readonly VITE_API_URL?: string;
    /** Sito pubblico (anteprima evento nel pannello). */
    readonly VITE_CLIENT_URL?: string;
    /** Pannello organizzatore (link "Sei un organizzatore?"). */
    readonly VITE_ADMIN_URL?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}

declare module '*.png' {
    const value: string;
    export default value;
}

declare module '*.jpg' {
    const value: string;
    export default value;
}

declare module '*.svg' {
    const value: string;
    export default value;
}

declare module '*.gif' {
    const value: string;
    export default value;
}
