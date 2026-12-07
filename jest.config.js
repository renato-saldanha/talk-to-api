module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testMatch: [
    '**/*.spec.ts',
    '**/*.integration.spec.ts',
  ],
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
  // .claude/ guarda os worktrees das ondas, cópias inteiras do projeto: sem isso, o jest da raiz roda as suítes deles
  // também e avisa da colisão entre os package.json. Com <rootDir>, um projeto que mora dentro de .claude/worktrees/
  // continua achando as próprias suítes.
  modulePathIgnorePatterns: ['<rootDir>/.claude/'],
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  collectCoverageFrom: [
    'src/**/*.(t|j)s',
    '!src/**/*.spec.ts',
    '!src/**/*.integration.spec.ts',
    '!**/node_modules/**',
    '!**/test/**',
    '!**/migrations/**',
    '!**/dist/**',
    '!src/main.ts',
    '!src/app.module.ts',
    '!src/**/scripts/**',
  ],
  coverageDirectory: 'coverage',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^src/(.*)$': '<rootDir>/src/$1',
  },
  coverageThreshold: {
    global: {
      branches: 85,
      functions: 85,
      lines: 85,
      statements: 85,
    },
  },
};
