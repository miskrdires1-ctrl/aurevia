const { TEST_ENV } = require('./env');

process.env.NODE_ENV = 'test';
Object.assign(process.env, TEST_ENV);
