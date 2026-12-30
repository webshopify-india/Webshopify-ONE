import { provideBrowserGlobalErrorListeners } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { BillingScreen } from './app/billing';

bootstrapApplication(BillingScreen, { providers: [provideBrowserGlobalErrorListeners()] }).catch((error) => console.error(error));
