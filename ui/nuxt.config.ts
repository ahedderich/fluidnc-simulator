export default defineNuxtConfig({
  ssr: false,  // SPA mode — purely client-side dev tool

  modules: [
    '@nuxtjs/tailwindcss',
    '@pinia/nuxt',
  ],

  devServer: {
    host: '0.0.0.0',
    port: 3000,
  },

  runtimeConfig: {
    public: {
      // Override with NUXT_PUBLIC_API_BASE env var in Docker
      apiBase: 'http://localhost:8080',
    },
  },

  compatibilityDate: '2024-11-01',
})
