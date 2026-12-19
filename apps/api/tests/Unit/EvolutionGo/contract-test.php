<?php
declare(strict_types=1);
require __DIR__.'/../../../app/Modules/WhatsApp/EvolutionGo/Contract.php';
use App\Modules\WhatsApp\EvolutionGo\Contract;

function check(bool $ok,string $label):void {if(!$ok)throw new RuntimeException($label);echo "PASS $label\n";}
$group='100000000000000000@g.us';$instance='fixture-instance';
function fixture(string $id,string $kind):array {
    $m=match($kind){'image'=>['imageMessage'=>['mimetype'=>'image/jpeg','caption'=>'synthetic','url'=>'https://encrypted.invalid/file'],'mediaUrl'=>'https://storage.invalid/file'], 'video'=>['videoMessage'=>['mimetype'=>'video/mp4','mediaKey'=>'AA=='],'base64'=>'AA=='], 'text'=>['extendedTextMessage'=>['text'=>'Olá']], 'reaction'=>['reactionMessage'=>['text'=>'❤️']], default=>[]};
    return ['event'=>'Message','instanceId'=>'fixture-instance','instanceToken'=>'FAKE_DO_NOT_LOG','data'=>['Info'=>['ID'=>$id,'Chat'=>'100000000000000000@g.us','Sender'=>'100000000000001@lid','SenderAlt'=>'5500000000000@s.whatsapp.net','IsGroup'=>true,'IsFromMe'=>false],'Message'=>$m]];
}
$a=Contract::normalize(fixture('P1','image'),$instance,$group);
check($a['decision']==='media'&&$a['type']==='image'&&$a['mediaRef']['kind']==='storage_url','image URL');
$b=Contract::normalize(fixture('V1','video'),$instance,$group);
check($b['type']==='video'&&$b['mediaRef']['kind']==='inline_base64','video inline');
$p=fixture('P2','image');unset($p['data']['Message']['mediaUrl']);
check(Contract::normalize($p,$instance,$group)['mediaRef']['kind']==='provider_download','encrypted URL not used directly');
check(Contract::normalize(fixture('T1','text'),$instance,$group)['decision']==='text','text private operator only');
check(Contract::normalize(fixture('R1','reaction'),$instance,$group)['decision']==='ignore','reaction not ingested');
$p=fixture('P3','image');$p['data']['Info']['IsFromMe']=true;
check(Contract::normalize($p,$instance,$group)['decision']==='ignore','own message loop guard when disabled');
$selfPhoto=Contract::normalize($p,$instance,$group,true);
check($selfPhoto['decision']==='media'&&$selfPhoto['key']['fromMe']===true,'own photo allowed when allowFromMe=true');
$selfReact=Contract::reaction($selfPhoto['key'],$instance,$group,'📸',true);
check($selfReact['body']['fromMe']===true&&$selfReact['body']['reaction']==='📸','reaction propagates fromMe=true');
$pSelfTxt=fixture('T-SELF','text');$pSelfTxt['data']['Info']['IsFromMe']=true;
$resSelfTxt=Contract::normalize($pSelfTxt,$instance,$group,true);
check($resSelfTxt['decision']==='ignore'&&($resSelfTxt['reason']??'')==='own_text','own text strictly ignored even when allowFromMe=true');
$pDataB64=fixture('V-DATA-B64','video');unset($pDataB64['data']['Message']['base64']);$pDataB64['data']['base64']='AA==';$pDataB64['data']['Info']['IsFromMe']=true;
$resDataB64=Contract::normalize($pDataB64,$instance,$group,true);
check($resDataB64['decision']==='media'&&$resDataB64['type']==='video'&&$resDataB64['mediaRef']['kind']==='inline_base64','own video with data.base64');
$pMeta=fixture('P-META','image');$pMeta['data']['Info']['PushName']='  Ana Paula  ';$pMeta['data']['Info']['Timestamp']='2026-12-17T11:30:29-03:00';
$resMeta=Contract::normalize($pMeta,$instance,$group);
check($resMeta['senderName']==='Ana Paula'&&$resMeta['providerSentAt']==='2026-12-17T14:30:29+00:00','PushName and RFC3339 Timestamp extracted');
$pDataPush=fixture('P-META-2','image');$pDataPush['data']['pushName']='Carlos Evento';
check(Contract::normalize($pDataPush,$instance,$group)['senderName']==='Carlos Evento','data.pushName fallback extracted');
$pUnavail=['event'=>'Message','instanceId'=>$instance,'data'=>['Info'=>['ID'=>'U1','IsFromMe'=>true,'IsGroup'=>false],'IsUnavailable'=>true]];
check(Contract::normalize($pUnavail,$instance,$group,true)['reason']==='unavailable_message','unavailable placeholder classified explicitly');
$p=fixture('P4','image');$p['data']['Info']['Chat']='200000000000000000@g.us';
check(Contract::normalize($p,$instance,$group)['decision']==='ignore','wrong group');
$p=fixture('P5','image');$p['data']['IsViewOnce']=true;
check(Contract::normalize($p,$instance,$group)['decision']==='ignore','view once');
$p=fixture('P6','image');$p['data']['Info']['Chat']=['user'=>'100000000000000000','server'=>'g.us'];
check(Contract::normalize($p,$instance,$group)['decision']==='media','structured JID');
check(Contract::normalize(fixture('P7','image'),'wrong',$group)['decision']==='ignore','wrong instance');
$r=Contract::reaction($a['key'],$instance,$group,'🕒');
check($r['body']['number']===$group&&$r['body']['participant']==='100000000000001@lid'&&$r['body']['id']==='P1'&&$r['body']['reaction']==='🕒','group reception clock reaction');
$r2=Contract::reaction($a['key'],$instance,$group,'📸');
check($r2['body']['reaction']==='📸','group published camera reaction');
$r=Contract::replyText($a['key'],$instance,$group,'Publicada!');
check($r['body']['quoted']['messageId']==='P1'&&$r['body']['formatJid']===false,'quoted text');
$r=Contract::replyMedia($a['key'],$instance,$group,'https://assets.invalid/test.jpg','image');
check($r['path']==='/send/media'&&$r['body']['quoted']['participant']==='100000000000001@lid','quoted image');
$seen=[];$duplicates=0;
for($i=0;$i<120;$i++){foreach([0,1] as $delivery){$m=Contract::normalize(fixture('burst-'.$i,$i<100?'image':'video'),$instance,$group);$k=json_encode([$m['key']['instanceId'],$m['key']['groupJid'],$m['key']['messageId']]);if(isset($seen[$k]))$duplicates++;else $seen[$k]=true;}}
check(count($seen)===120&&$duplicates===120,'synthetic burst identity only; not database test');

// V19 interactive presentations contract tests (pure, synthetic identifiers only)
$sendMsgEvt = fixture('SM-1', 'text');
$sendMsgEvt['event'] = 'SendMessage';
$sendMsgEvt['data']['Info']['IsFromMe'] = true;
check((Contract::normalize($sendMsgEvt, $instance, $group, true, true, ['5548999990001'], ['100000000000001@lid'])['reason'] ?? '') === 'api_send_message_event', 'V19 SendMessage event explicitly distinguished and ignored');

$ownTxtUnauth = fixture('T-SELF-UNAUTH', 'text');
$ownTxtUnauth['data']['Info']['IsFromMe'] = true;
$ownTxtUnauth['data']['Info']['Sender'] = '999999999999999@lid';
$ownTxtUnauth['data']['Info']['SenderAlt'] = '';
check((Contract::normalize($ownTxtUnauth, $instance, $group, true, true, ['5548999990001'], ['100000000000001@lid'])['reason'] ?? '') === 'own_text_unauthorized_sender', 'V19 unauthorized own sender rejected even when flag enabled');

$ownTxtLid = fixture('T-SELF-LID', 'text');
$ownTxtLid['data']['Info']['IsFromMe'] = true;
$ownTxtLid['data']['Info']['Sender'] = '100000000000001@lid';
$ownTxtLid['data']['Info']['SenderAlt'] = '';
$ownTxtLid['data']['Message']['extendedTextMessage']['text'] = '10-Aviso teste 🎉';
$resLid = Contract::normalize($ownTxtLid, $instance, $group, true, true, ['5548999990001'], ['100000000000001@lid']);
check($resLid['decision'] === 'text' && ($resLid['authorizedForPresentation'] ?? false) === true, 'V19 authorized own LID with empty SenderAlt accepted when flag enabled');

$ownTxtPn = fixture('T-SELF-PN', 'text');
$ownTxtPn['data']['Info']['IsFromMe'] = true;
$ownTxtPn['data']['Info']['Sender'] = '554899990001:1@s.whatsapp.net';
$ownTxtPn['data']['Info']['SenderAlt'] = '';
$resPn = Contract::normalize($ownTxtPn, $instance, $group, true, true, ['5548999990001'], []);
check($resPn['decision'] === 'text' && ($resPn['authorizedForPresentation'] ?? false) === true, 'V19 authorized own PN with :device and BR 12/13-digit match accepted');

$guestCap = fixture('P-GUEST-CAP', 'image');
$guestCap['data']['Info']['IsFromMe'] = false;
$resGuestCap = Contract::normalize($guestCap, $instance, $group, true, true, ['5548999990001'], ['100000000000001@lid']);
check($resGuestCap['decision'] === 'media' && ($resGuestCap['authorizedForPresentation'] ?? true) === false, 'V19 guest image caption stays private (never auto presentation)');

$ownCap = fixture('P-OWN-CAP', 'image');
$ownCap['data']['Info']['IsFromMe'] = true;
$ownCap['data']['Info']['Sender'] = '100000000000001@lid';
$ownCap['data']['Info']['SenderAlt'] = '';
$resOwnCap = Contract::normalize($ownCap, $instance, $group, true, true, ['5548999990001'], ['100000000000001@lid']);
check($resOwnCap['decision'] === 'media' && ($resOwnCap['authorizedForPresentation'] ?? false) === true, 'V19 authorized own image caption marked eligible for presentation');

$reservedId = Contract::generateOutboundMessageId();
$replyWithId = Contract::replyText($a['key'], $instance, $group, 'Resposta teste', false, $reservedId);
check(($replyWithId['body']['id'] ?? '') === $reservedId && str_starts_with($reservedId, 'ANV'), 'V19 replyText supports pre-reserved outbound message ID');
