const linaria = require.resolve('linaria', { paths: [`${__dirname}/packages/web`] });
jest.doMock(linaria, () => ({
    css: jest.fn(() => ''),
}));

const redis = require.resolve('redis', { paths: [`${__dirname}/packages/database`] });
jest.doMock(redis, () => jest.requireActual('redis-mock'));
