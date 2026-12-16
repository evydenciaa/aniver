<?php
declare(strict_types=1);

namespace App\Modules\Media\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Media extends Model
{
    protected $table = 'media';

    protected $fillable = [
        'public_id',
        'event_id',
        'source_id',
        'media_type',
        'mime',
        'width',
        'height',
        'duration_ms',
        'bytes',
        'storage_key',
        'checksum_sha256',
        'processing_status',
        'safety_status',
        'first_published_at',
        'published_sequence',
        'public_version',
        'active_generation',
        'error_code',
    ];

    protected function casts(): array
    {
        return [
            'width' => 'integer',
            'height' => 'integer',
            'duration_ms' => 'integer',
            'bytes' => 'integer',
            'published_sequence' => 'integer',
            'public_version' => 'integer',
            'active_generation' => 'integer',
            'first_published_at' => 'datetime',
        ];
    }

    public function editorial(): HasOne
    {
        return $this->hasOne(MediaEditorial::class, 'media_id');
    }

    public function variants(): HasMany
    {
        return $this->hasMany(MediaVariant::class, 'media_id');
    }
}
