module.exports = async () => {
  const pg = globalThis.__AUREVIA_TEST_PG__;
  if (pg) {
    try {
      await pg.stop();
    } catch (err) {
      console.error('Failed to stop embedded test postgres', err);
    }
  }
};
