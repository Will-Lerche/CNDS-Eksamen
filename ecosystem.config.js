// Formål: opsætning til PM2 (procesmanager) på app-Dropletten.
// Starter TO instanser af server.js (port 3000 og 3001) til load balancing bag
// Nginx, samt ÉN instans af worker.js, så notifikationskøen behandles pænt uden dubletter.
// Start / opdatér på serveren med:
//   pm2 startOrReload ecosystem.config.js --update-env

module.exports = {
  apps: [
    {
      name: 'cnds-server-1',
      script: 'backend/server.js',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
        INSTANCE_NAME: 'app-1',
      },
    },
    {
      name: 'cnds-server-2',
      script: 'backend/server.js',
      env: {
        NODE_ENV: 'production',
        PORT: 3001,
        INSTANCE_NAME: 'app-2',
      },
    },
    {
      // Kører altid som én proces, så samme besked i køen ikke sendes to gange.
      name: 'cnds-worker',
      script: 'backend/worker.js',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
