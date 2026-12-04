export default {async fetch(request,env){
 const response=await env.ASSETS.fetch(request);
 const secured=new Response(response.body,response);
 secured.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
 secured.headers.set('X-Robots-Tag','noindex, nofollow');
 secured.headers.set('Cache-Control','no-store');
 return secured;
}};
