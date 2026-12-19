<?php

use App\Modules\Editorial\Http\Controllers\EditorialController;
use App\Modules\Gallery\Http\Controllers\GalleryController;
use App\Modules\Inbound\Http\Controllers\EvolutionWebhookController;
use App\Modules\Inbound\Http\Controllers\WhatsAppAdminController;
use App\Modules\Operations\Http\Controllers\AuditLogController;
use App\Modules\Operations\Http\Controllers\AuthController;
use App\Modules\Operations\Http\Controllers\DiagnosticsController;
use App\Modules\Operations\Http\Controllers\HealthController;
use App\Modules\Operations\Http\Controllers\ManifestController;
use App\Modules\Operations\Http\Middleware\OptionalSession;
use App\Modules\Operations\Http\Middleware\RequirePublicGalleryAccess;
use App\Modules\Presentations\Http\Controllers\PresentationController;
use App\Modules\Upload\Http\Controllers\TusHookController;
use App\Modules\Upload\Http\Controllers\UploadController;
use App\Modules\Wall\Http\Controllers\WallController;
use Illuminate\Support\Facades\Route;

// Health endpoints (minimal, no sensitive details)
Route::get('/health', [HealthController::class, 'summary']);
Route::get('/health/live', [HealthController::class, 'live']);
Route::get('/health/ready', [HealthController::class, 'ready']);

// Internal & machine-authenticated endpoints (CSRF excluded in bootstrap/app.php)
Route::post('/internal/tus/hooks', [TusHookController::class, 'handle']);
Route::get('/internal/tus/auth', [TusHookController::class, 'authorizeTransport'])->middleware([OptionalSession::class]);
Route::post('/webhooks/evolution-go', [EvolutionWebhookController::class, 'handle'])->middleware('throttle:webhook');

// Official paired wall session endpoints (Bearer wall session token, never URL key)
Route::post('/wall/pair', [WallController::class, 'pair'])->middleware(['web']);
Route::post('/wall/heartbeat', [WallController::class, 'heartbeat']);
Route::post('/wall/commands/{commandId}/ack', [WallController::class, 'ackCommand']);
Route::post('/wall/presentations/{publicId}/started', [PresentationController::class, 'pairedStarted']);
Route::post('/wall/presentations/{publicId}/completed', [PresentationController::class, 'pairedCompleted']);

// Public read endpoints (rate-limited at Nginx C layer; no anonymous Redis sessions created)
Route::middleware([OptionalSession::class])->group(function (): void {
    Route::get('/public/manifest', [ManifestController::class, 'show']);

    Route::middleware([RequirePublicGalleryAccess::class])->group(function (): void {
        Route::get('/public/gallery/media', [GalleryController::class, 'media']);
        Route::get('/public/gallery/featured', [GalleryController::class, 'featured']);
        Route::get('/public/changes', [GalleryController::class, 'changes']);
        Route::get('/public/wall/state', [WallController::class, 'publicState']);
        Route::get('/public/wall/presentations', [PresentationController::class, 'publicQueue']);
    });
});

// Session-backed CSRF, Auth & Admin endpoints (strict RBAC + CSRF)
Route::middleware(['web'])->group(function (): void {
    Route::get('/csrf', [AuthController::class, 'csrf']);
    Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:login');
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);

    // Admin & Operator authenticated endpoints (strict RBAC + CSRF)
    Route::prefix('admin')->middleware(['role:admin,operator'])->group(function (): void {
        Route::get('/diagnostics', [DiagnosticsController::class, 'show']);
        Route::get('/audit-logs', [AuditLogController::class, 'index']);

        // Bulk upload orchestration
        Route::get('/uploads/batches', [UploadController::class, 'listRecentBatches']);
        Route::post('/uploads/batches', [UploadController::class, 'createBatch']);
        Route::post('/uploads/batches/{batchPublicId}/files', [UploadController::class, 'registerFiles']);
        Route::get('/uploads/batches/{batchPublicId}', [UploadController::class, 'showBatch']);
        Route::delete('/uploads/files/{filePublicId}', [UploadController::class, 'cancelFile']);

        // Editorial moderation
        Route::get('/media', [EditorialController::class, 'index']);
        Route::post('/media/bulk', [EditorialController::class, 'bulkAction']);
        Route::get('/media/{publicId}', [EditorialController::class, 'show']);
        Route::post('/media/{publicId}/{action}', [EditorialController::class, 'action'])
            ->whereIn('action', ['hide', 'restore', 'feature', 'unfeature', 'approve', 'reprocess']);

        // Wall remote control
        Route::get('/wall/snapshot', [WallController::class, 'adminSnapshot']);
        Route::patch('/wall/settings', [WallController::class, 'updateSettings']);
        Route::post('/wall/commands', [WallController::class, 'sendCommand']);

        // Interactive wall presentations (admin & operator)
        Route::get('/wall/presentations', [PresentationController::class, 'adminIndex']);
        Route::post('/wall/presentations', [PresentationController::class, 'adminStore']);
        Route::post('/wall/presentations/{publicId}/cancel', [PresentationController::class, 'adminCancel']);
        Route::post('/wall/presentations/{publicId}/requeue', [PresentationController::class, 'adminRequeue']);

        // Private operator WhatsApp inbox, emoji reactions, quoted replies & runtime settings
        Route::get('/whatsapp/messages', [WhatsAppAdminController::class, 'messages']);
        Route::get('/whatsapp/intents', [WhatsAppAdminController::class, 'intents']);
        Route::get('/whatsapp/status', [WhatsAppAdminController::class, 'status']);
        Route::post('/whatsapp/react', [WhatsAppAdminController::class, 'react']);
        Route::post('/whatsapp/reply', [WhatsAppAdminController::class, 'reply']);

        // On-demand reconciler trigger & branding inspection
        Route::post('/ops/reconcile', [DiagnosticsController::class, 'triggerReconcile']);
        Route::get('/event/branding', [DiagnosticsController::class, 'showBranding']);

        // Admin-only event, branding, presentation WhatsApp account & WhatsApp policy toggles
        Route::middleware(['role:admin'])->group(function (): void {
            Route::delete('/media/{publicId}', [EditorialController::class, 'destroy']);
            Route::patch('/wall/presentations/settings', [PresentationController::class, 'adminUpdateSettings']);
            Route::post('/wall/presentations/sync-whatsapp-identity', [PresentationController::class, 'adminSyncWhatsAppIdentity']);
            Route::patch('/whatsapp/settings', [WhatsAppAdminController::class, 'updateSettings']);
            Route::patch('/event/settings', [DiagnosticsController::class, 'updateEventSettings']);
            Route::patch('/event/branding', [DiagnosticsController::class, 'updateBranding']);
        });
    });
});

