/* eslint-disable react/jsx-props-no-spreading */
import React from 'react';
import { Provider } from 'react-redux';
import App from './src/App';
import store from './src/state/store';
import { SiteBrandingProvider } from './src/hooks/useSiteBranding';

export default function Main(props: any) {
    return (
        <Provider store={store}>
            <SiteBrandingProvider><App {...props} /></SiteBrandingProvider>
        </Provider>
    );
}
