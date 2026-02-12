
import React from 'react';
import { AppStatus } from '../types';

interface HeaderProps {
  status: AppStatus;
}

export const Header: React.FC<HeaderProps> = ({ status }) => {
  const getStatusDisplay = () => {
    switch (status) {
      case AppStatus.ACTIVE:
        return { label: 'Live Interpreter Active', color: 'bg-green-500 shadow-green-500/50' };
      case AppStatus.CONNECTING:
        return { label: 'Connecting...', color: 'bg-yellow-500 animate-pulse' };
      case AppStatus.ERROR:
        return { label: 'Connection Error', color: 'bg-red-500' };
      default:
        return { label: 'Ready to Start', color: 'bg-slate-700' };
    }
  };

  const statusInfo = getStatusDisplay();

  return (
    <header className="border-b border-slate-800 bg-slate-900/50 backdrop-blur-md sticky top-0 z-50">
      <div className="container mx-auto px-4 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="bg-indigo-600 p-2 rounded-lg">
            <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
            </svg>
          </div>
          <h1 className="text-xl font-bold bg-gradient-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">
            SignVoice
          </h1>
        </div>

        <div className="flex items-center gap-3 bg-slate-800/50 px-3 py-1.5 rounded-full border border-slate-700">
          <div className={`w-2.5 h-2.5 rounded-full ${statusInfo.color} shadow-lg`} />
          <span className="text-sm font-medium text-slate-300">{statusInfo.label}</span>
        </div>
      </div>
    </header>
  );
};
