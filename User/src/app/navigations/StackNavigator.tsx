import React from 'react';
import { createStackNavigator} from '@react-navigation/stack';

import { selectNeedsPersonalization, useUserStore } from '../../store/userStore';

import { DrawerNavigator }        from './DrawerNavigator';
import { WelcomeScreen }          from '../../features/auth/screen/WelcomeScreen';
import { AvatarPickerScreen }     from '../../features/auth/screen/AvatarPickerScreen';
import { ForgotPasswordScreen }   from '../../features/auth/screen/ForgotPasswordScreen';
import { SignInScreen }           from '../../features/auth/screen/SignInScreen';
import { SignUpScreen }           from '../../features/auth/screen/SignUpScreen';
import { ProfilePersonalizationScreen } from '../../features/auth/screen/ProfilePersonalizationScreen';
import { StudentSignInMethod }    from '../../features/auth/services/studentSession';
export type RootStackParams = {
  WelcomeScreen:        undefined;
  SignInScreen:         undefined;
  SignUpScreen:         undefined;
  ForgotPasswordScreen: undefined;
  AvatarPickerScreen:   { uid: string; displayName: string; method: StudentSignInMethod };
  ProfilePersonalizationScreen: undefined;
  MainApp:              undefined;
};

const Stack = createStackNavigator<RootStackParams>();

export const StackNavigator = () => {
  const isLoggedIn = useUserStore(state => state.isLoggedIn);
  const needsPersonalization = useUserStore(selectNeedsPersonalization);

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        animation: 'none',
      }}
    >
      {isLoggedIn ? (
        <>
          {needsPersonalization ? (
            <Stack.Screen
              name="ProfilePersonalizationScreen"
              component={ProfilePersonalizationScreen}
              options={{ animation: 'fade', gestureEnabled: false }}
            />
          ) : (
            <Stack.Screen name="MainApp" component={DrawerNavigator} />
          )}
        </>
      ) : (
        <>
          <Stack.Screen name="WelcomeScreen"       component={WelcomeScreen} />
          <Stack.Screen name="SignInScreen"        component={SignInScreen} />
          <Stack.Screen name="SignUpScreen"        component={SignUpScreen} />
          <Stack.Screen name="ForgotPasswordScreen" component={ForgotPasswordScreen} />
          <Stack.Screen
            name="AvatarPickerScreen"
            component={AvatarPickerScreen}
            options={{ animation: 'slide_from_bottom' }}
          />
        </>
      )}
    </Stack.Navigator>
  );
};
