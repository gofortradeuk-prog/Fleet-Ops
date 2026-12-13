import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { usePermission } from '../../hooks/usePermission';
import type { AppModule, PermissionAction } from '../../types/auth';

interface CanProps {
  module: AppModule;
  action: PermissionAction;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

export const Can: React.FC<CanProps> = ({ module, action, fallback = null, children }) => {
  const allowed = usePermission(module, action);
  return allowed ? <>{children}</> : <>{fallback}</>;
};

interface ProtectedRouteProps {
  module?: AppModule;
  action?: PermissionAction;
  children: React.ReactNode;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  module,
  action = 'view',
  children,
}) => {
  const { authReady, loading, userProfile } = useAuth();
  const location = useLocation();
  const allowed = usePermission(module ?? 'dashboard', action);

  if (!authReady || loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" />
          <p className="text-sm font-medium text-slate-600">Verifying session…</p>
        </div>
      </div>
    );
  }

  if (!userProfile) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (module && !allowed) {
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
};
