const backend = require('../backend/jest.config')
module.exports = {
  ...backend,
  displayName: 'Frontend',
  roots: [
    '<rootDir>/src/frontend/shell',
    '<rootDir>/src/frontend/views/ember',
    '<rootDir>/src/frontend/components/ember'
  ]
}
