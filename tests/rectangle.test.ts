import { PLACES } from './helpers'
import { checkPlace } from './place'

checkPlace('innsbruck', 15, ['water', 'road', 'building'], 2000, {
  frame: { center: PLACES.innsbruck, rotation: 20, size: [180, 110], groundWidth: 2000 },
})
