<?php
declare(strict_types=1);

namespace App\Modules\Media\Models;

use Illuminate\Database\Eloquent\Model;

class MediaVariant extends Model
{
    protected $table = 'media_variants';
    public $timestamps = false;

    protected $fillable = [
        'media_id',
        'variant_key',
        'generation',
        'storage_key',
        'mime',
        'width',
        'height',
        'bytes',
        'checksum_sha256',
        'confirmed',
        'created_at',
    ];

    protected function casts(): array
    {
        return [
            'generation' => 'integer',
            'width' => 'integer',
            'height' => 'integer',
            'bytes' => 'integer',
            'confirmed' => 'boolean',
            'created_at' => 'datetime',
        ];
    }
}
