const { handler } = require('../apps/api/dist/serverless');

module.exports = async function aureviaApi(req, res) {
  return handler(req, res);
};
