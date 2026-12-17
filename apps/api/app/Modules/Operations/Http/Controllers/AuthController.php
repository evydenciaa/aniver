<?php
declare(strict_types=1);

namespace App\Modules\Operations\Http\Controllers;

use App\Modules\Operations\Models\User;
use App\Modules\Operations\Services\AuditLogService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;

class AuthController
{
    public function __construct(
        private readonly AuditLogService $audit,
    ) {}

    public function csrf(): JsonResponse
    {
        return response()->json(['csrf_token' => csrf_token()]);
    }

    public function login(Request $request): JsonResponse
    {
        $data = $request->validate([
            'username' => ['required', 'string', 'max:80'],
            'password' => ['required', 'string', 'max:200'],
        ]);

        $user = User::query()
            ->where('username', $data['username'])
            ->where('active', true)
            ->first();

        if ($user === null || !Hash::check($data['password'], $user->password)) {
            $this->audit->record('auth', 'login_failed', 'warning', [
                'username' => mb_substr($data['username'], 0, 80),
                'ip' => $request->ip(),
            ]);

            return response()->json(['error' => 'invalid_credentials'], 401);
        }

        Auth::login($user);
        if ($request->hasSession()) {
            $request->session()->regenerate();
        }

        $this->audit->record('auth', 'login_ok', 'info', [
            'username' => $user->username,
            'role' => $user->role,
        ], actorId: (int) $user->id);

        return response()->json([
            'user' => [
                'id' => $user->id,
                'username' => $user->username,
                'name' => $user->name,
                'role' => $user->role,
            ],
            'csrf_token' => csrf_token(),
        ]);
    }

    public function me(Request $request): JsonResponse
    {
        $user = $request->user();
        if ($user === null || !$user->active) {
            return response()->json(['error' => 'unauthenticated'], 401);
        }

        return response()->json([
            'user' => [
                'id' => $user->id,
                'username' => $user->username,
                'name' => $user->name,
                'role' => $user->role,
            ],
            'csrf_token' => csrf_token(),
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        Auth::guard('web')->logout();
        if ($request->hasSession()) {
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return response()->json(['ok' => true]);
    }
}
