import { afterAll } from 'bun:test'
import { stopSharedEngines } from './engines'

// In a preload file this runs once, after the last test of the whole run rather than of each file.
afterAll(stopSharedEngines)
