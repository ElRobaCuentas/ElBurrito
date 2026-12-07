import {NativeModules} from 'react-native';

export const isPilotLab = NativeModules.PilotPin?.lab === true;
export const pilotLabHost =
  isPilotLab && NativeModules.PilotPin?.labUsb === true ? 'localhost' : '10.0.2.2';
export const pilotLabDatabaseOrigin = `http://${pilotLabHost}:9000`;
