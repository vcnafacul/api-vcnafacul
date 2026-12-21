module.exports = {
  presets: [
    ['@babel/preset-env', { targets: { node: 'current' } }],
    // JSX automático, como o tsconfig ("jsx": "react-jsx"): os templates .tsx
    // de e-mail não importam React.
    ['@babel/preset-react', { runtime: 'automatic' }],
    '@babel/preset-typescript',
  ],
  plugins: [
    ['@babel/plugin-proposal-decorators', { legacy: true }],
  ],
};
