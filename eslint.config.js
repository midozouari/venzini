import config from '@venzini/config/eslint';

// The Python libraries of ml/ and the private files contain JavaScript that is not ours.
export default [{ ignores: ['ml/.venv/**', 'private-data/**'] }, ...config];
