import { boot } from './app.js';
import { showBootError } from './views.js';

boot().catch((error) => {
  console.error(error);
  showBootError(`DANGER_ZONE_7 CLIENT could not start: ${error?.message || 'unknown error'}.`);
});
