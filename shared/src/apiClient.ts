import axios from "axios";
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY, clearAuthTokens } from "./authTokens";
import { API_BASE_URL, APP_BASE_PATH } from "./env";

function getStorage(): Storage | null {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
}

const apiClient = axios.create({
    baseURL: API_BASE_URL,
});

// Attach access token to every request
apiClient.interceptors.request.use(
    (config) => {
        const storage = getStorage();
        const token = storage?.getItem(ACCESS_TOKEN_KEY);
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => Promise.reject(error)
);

/**
 * Il rinnovo del token è stato rifiutato dal server (refresh scaduto, revocato
 * o malformato): solo allora la sessione è davvero finita. Errore di rete,
 * timeout o 5xx non dicono niente sulla sessione: l'utente resta dov'è (lo
 * scanner all'ingresso con la rete a singhiozzo) e il rinnovo si riprova alla
 * prossima chiamata che riceve 401.
 */
export function isRefreshRejected(error: unknown): boolean {
    const status = (error as { response?: { status?: number } } | null)?.response?.status;
    return status === 400 || status === 401 || status === 403;
}

// Handle 401 responses: try to refresh token, or redirect to home
let isRefreshing = false;
let failedQueue: { resolve: (token: string) => void; reject: (error: unknown) => void }[] = [];

const processQueue = (error: unknown, token: string | null = null) => {
    failedQueue.forEach((prom) => {
        if (token) {
            prom.resolve(token);
        } else {
            prom.reject(error);
        }
    });
    failedQueue = [];
};

apiClient.interceptors.response.use(
    (response) => response,
    async (error) => {
        const originalRequest = error.config;

        // Only attempt refresh if the original request had a token (user was logged in)
        const hadToken = originalRequest.headers?.Authorization?.startsWith("Bearer ");
        if (
            error.response?.status === 401 &&
            !originalRequest._retry &&
            !originalRequest.url?.includes("/api/token/") &&
            hadToken
        ) {
            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    failedQueue.push({
                        resolve: (token: string) => {
                            originalRequest.headers.Authorization = `Bearer ${token}`;
                            resolve(apiClient(originalRequest));
                        },
                        reject: (err: unknown) => reject(err),
                    });
                });
            }

            originalRequest._retry = true;
            isRefreshing = true;

            const storage = getStorage();
            const refreshToken = storage?.getItem(REFRESH_TOKEN_KEY);
            if (!refreshToken) {
                isRefreshing = false;
                if (storage) clearAuthTokens(storage);
                if (typeof window !== "undefined") window.location.href = APP_BASE_PATH;
                return Promise.reject(error);
            }

            try {
                const res = await axios.post(
                    `${apiClient.defaults.baseURL}/api/token/refresh/`,
                    { refresh: refreshToken }
                );
                const newAccess = res.data.access;
                if (storage) storage.setItem(ACCESS_TOKEN_KEY, newAccess);
                processQueue(null, newAccess);
                originalRequest.headers.Authorization = `Bearer ${newAccess}`;
                return apiClient(originalRequest);
            } catch (refreshError) {
                processQueue(refreshError, null);
                if (!isRefreshRejected(refreshError)) {
                    // Rete giù: niente logout né redirect, i token restano. Il chiamante
                    // riceve l'errore di rete e può riprovare (lo scanner lavora offline).
                    return Promise.reject(refreshError);
                }
                if (storage) clearAuthTokens(storage);
                if (typeof window !== "undefined") window.location.href = APP_BASE_PATH;
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }

        return Promise.reject(error);
    }
);

export default apiClient;
