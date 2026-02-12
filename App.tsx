
import React, { useState, useCallback } from 'react';
import { Header } from './components/Header';
import { LiveSignInterpreter } from './components/LiveSignInterpreter';
import { AppStatus } from './types';

const App: React.FC = () => {
  const [status, setStatus] = useState<AppStatus>(AppStatus.IDLE);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleStatusChange = useCallback((newStatus: AppStatus, error?: string) => {
    setStatus(newStatus);
    if (error) setErrorMessage(error);
    else setErrorMessage(null);
  }, []);

  return (
    <div className="flex flex-col min-h-screen bg-slate-950">
      <Header status={status} />
      
      <main className="flex-1 container mx-auto px-4 py-8 flex flex-col items-center justify-center">
        {errorMessage && (
          <div className="bg-red-500/10 border border-red-500 text-red-500 px-4 py-2 rounded-lg mb-6 max-w-2xl w-full text-center">
            {errorMessage}
          </div>
        )}
        
        <LiveSignInterpreter 
          onStatusChange={handleStatusChange}
          status={status}
        />
      </main>

      <footer className="py-6 text-center text-slate-500 text-sm">
        <p>© 2024 SignVoice AI • Powered by Gemini 2.5 Live</p>
      </footer>
    </div>
  );
};

export default App;
