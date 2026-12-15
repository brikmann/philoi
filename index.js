// App entry. Same as expo-router's own ("main": "expo-router/entry"), with one thing first: the
// background auto check-in task must be defined at module scope before anything renders, because
// the OS can start the app headless just to deliver location fixes (src/lib/location/background-task.ts).
import './src/lib/location/background-task';
import 'expo-router/entry';
