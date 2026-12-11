import type { Theme } from 'bifrost-sdk/agents'
import { coloursOf } from './tokens'

const forest: Theme = {
  id: 'forest', name: 'Forest', mode: 'dark',
  colours: coloursOf(`
    --ground: #0a1410;
    --panel: #12201a;
    --text: #e6f2ea;
    --accent: #5fd39a;
    --good: #5fd39a;
    --warn: #e8c15a;
    --bad: #ff7d6b;
  `),
}
export default forest
