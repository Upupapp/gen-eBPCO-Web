import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastContainer } from './shared/toast/toast-container';
import { SplashScreen } from './shared/splash-screen/splash-screen';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ToastContainer, SplashScreen],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {}
