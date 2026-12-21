(function(){var p=new URLSearchParams(location.search).get('lang');var l=p||((navigator.language||'en').toLowerCase().startsWith('tr')?'tr':'en');document.body.className=l;
document.getElementById('lb').onclick=function(){document.body.className=document.body.className=='tr'?'en':'tr'};})();
